import { jsx, Fragment } from '@zhin.js/jsx';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import type { ConversationRef } from '@zhin.js/im';
import type { Locale } from 'zhin.js/i18n';
import { messages as t, sourceName as displayName } from './i18n.js';
import { sourceConfigMap, formatDuration } from './config.js';
import type { MusicInfo, MusicDetail, MusicSource } from './types.js';
import type { MusicRuntime } from './runtime.js';
import { describeMusicError } from './http.js';
import { resolveMessageIds, sessionKey } from './session.js';

export const ALL_MUSIC_SOURCES: readonly MusicSource[] = ['qq', 'netease', 'kuwo', 'kugou'];

const SHORT_SOURCE_LABEL_ZH: Record<MusicSource, string> = {
  qq: 'QQ',
  netease: '网易云',
  kuwo: '酷我',
  kugou: '酷狗',
};

const SHORT_SOURCE_LABEL_EN: Record<MusicSource, string> = {
  qq: 'QQ',
  netease: 'NetEase',
  kuwo: 'Kuwo',
  kugou: 'Kugou',
};

export function sourceSwitchLabel(source: MusicSource, locale: Locale = 'zh-CN'): string {
  return locale === 'en' ? SHORT_SOURCE_LABEL_EN[source] : SHORT_SOURCE_LABEL_ZH[source];
}

export async function searchMusic(
  runtime: MusicRuntime,
  keyword: string,
  source?: MusicSource,
  limit = 5,
  locale: Locale = 'zh-CN',
): Promise<
  | {
      success: true;
      keyword: string;
      source: MusicSource;
      results: MusicInfo[];
      total: number;
    }
  | {
      success: false;
      keyword: string;
      source: MusicSource;
      error: string;
    }
> {
  const s: MusicSource = source ?? 'qq';
  const service = runtime.services[s];
  if (!service) {
    return { success: false, keyword, source: s, error: t(locale)('unsupported', { source: s }) };
  }
  let results: MusicInfo[];
  try {
    results = await service.search(keyword, limit);
  } catch (error) {
    return { success: false, keyword, source: s, error: describeMusicError(error, locale) };
  }
  return {
    success: true,
    keyword,
    source: s,
    results,
    total: results.length,
  };
}

export async function shareMusicDetail(runtime: MusicRuntime, id: string, source: MusicSource, locale: Locale = 'zh-CN') {
  const service = runtime.services[source];
  if (!service) {
    return { success: false as const, error: t(locale)('unsupported', { source }) };
  }
  try {
    const detail = await service.getDetail(id);
    return { success: true as const, music: detail };
  } catch (error) {
    return {
      success: false as const,
      error: describeMusicError(error, locale),
    };
  }
}

export function formatSearchResults(results: readonly MusicInfo[], source: MusicSource, locale: Locale = 'zh-CN'): string {
  const sourceName = displayName(source, locale) ?? source;
  if (results.length === 0) return t(locale)('noResults', { source: sourceName });
  const lines = results.map((m, i) => {
    const parts = [m.title];
    if (m.artist) parts.push(m.artist);
    const duration = m.duration ? ` [${formatDuration(m.duration)}]` : '';
    return `${i + 1}. ${parts.join(' - ')}${duration}`;
  });
  return t(locale)('results', { source: sourceName, lines: lines.join('\n') });
}

export function buildMusicShareSegment(detail: MusicDetail) {
  const config = sourceConfigMap[detail.source];
  return {
    type: 'share' as const,
    data: {
      title: detail.title,
      url: detail.url,
      image: detail.image,
      audio: detail.audio,
      duration: detail.duration,
      artist: detail.artist,
      config,
    },
  };
}

export interface SearchReplyOptions {
  readonly runtime: MusicRuntime;
  readonly keyword: string;
  readonly results: readonly MusicInfo[];
  readonly source: MusicSource;
  readonly pageSize: number;
  readonly locale?: Locale;
  readonly ids?: { readonly conversation: ConversationRef; readonly senderId: string } | null;
}

/**
 * Build the search results reply with plain-text listing plus inline interactive buttons:
 * - Play buttons (1–5) invoking `shareMusicDetail` -> `buildMusicShareSegment` and clearing session
 * - Source-switch buttons (QQ / 网易云 / 酷我 / 酷狗, excluding current source) re-running `searchMusic`
 */
export function buildSearchResultsReply(options: SearchReplyOptions): SendContent {
  const { runtime, keyword, results, source, pageSize, locale = 'zh-CN', ids } = options;
  const text = formatSearchResults(results, source, locale);

  const playButtons = results.slice(0, 5).map((song, index) =>
    jsx('button', {
      label: String(index + 1),
      style: 'primary',
      onClick: async (clickMessage: Message): Promise<SendContent> => {
        if (ids) {
          runtime.sessions.delete(sessionKey(ids.conversation, ids.senderId));
        }
        const clickIds = resolveMessageIds(clickMessage);
        if (clickIds) {
          runtime.sessions.delete(sessionKey(clickIds.conversation, clickIds.senderId));
        }
        const detailResult = await shareMusicDetail(runtime, song.id, song.source, locale);
        if (!detailResult.success) {
          return t(locale)('detailFailed', {
            source: displayName(song.source, locale) ?? song.source,
            title: song.title,
            error: detailResult.error,
          });
        }
        return buildMusicShareSegment(detailResult.music);
      },
    }),
  );

  const sourceButtons = ALL_MUSIC_SOURCES
    .filter((candidate) => candidate !== source)
    .map((nextSource) =>
      jsx('button', {
        label: sourceSwitchLabel(nextSource, locale),
        style: 'secondary',
        onClick: async (clickMessage: Message): Promise<SendContent> => {
          const nextResult = await searchMusic(runtime, keyword, nextSource, pageSize, locale);
          if (!nextResult.success) {
            return t(locale)('searchFailed', {
              source: displayName(nextSource, locale),
              error: nextResult.error,
            });
          }
          if (nextResult.total === 0) {
            return t(locale)('noMatch', {
              source: displayName(nextSource, locale),
              keyword,
            });
          }
          const activeIds = resolveMessageIds(clickMessage) ?? ids ?? null;
          if (activeIds) {
            runtime.sessions.set(sessionKey(activeIds.conversation, activeIds.senderId), {
              locale,
              results: nextResult.results,
              source: nextResult.source,
              keyword,
              timestamp: Date.now(),
            });
          }
          return buildSearchResultsReply({
            runtime,
            keyword,
            results: nextResult.results,
            source: nextResult.source,
            pageSize,
            locale,
            ids: activeIds,
          });
        },
      }),
    );

  return [
    text,
    jsx(Fragment, {
      children: [
        ...playButtons,
        ...sourceButtons,
      ],
    }),
  ];
}
