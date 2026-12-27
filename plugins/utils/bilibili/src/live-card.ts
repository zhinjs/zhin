import { fetchPublicMediaBytes } from '@zhin.js/kernel';
import { jsx, renderToHtml } from '@zhin.js/jsx';
import { CardHeader, composeCard, DEFAULT_CARD_THEME, Row, StatChip } from '@zhin.js/components';
import { segment } from 'zhin.js';
import type { Locale } from 'zhin.js/i18n';
import type { LiveInfo, RoomInfo } from './api.js';
import { formatLiveStart, formatRoom, liveStatusText } from './format.js';
import { messages as t } from './i18n.js';

export const BILI_LIVE_CARD_WIDTH = 480;

const BILI_PINK = '#fb7299';
const COVER_FETCH = { timeoutMs: 2500, maxBytes: 2_000_000, allowHttp: true } as const;

/** Embed remote cover bytes as a data URL so slow or blocked CDNs never stall card rendering. */
export async function embedCoverImage(
  url: string | undefined,
  fetchBytes = fetchPublicMediaBytes,
): Promise<string | undefined> {
  if (!url) return undefined;
  const result = await fetchBytes(url, COVER_FETCH).catch(() => undefined);
  if (!result?.ok || !/^image\/(?:png|jpeg|gif|webp)$/u.test(result.mimeType ?? '')) return undefined;
  return `data:${result.mimeType};base64,${result.bytes.toString('base64')}`;
}

function statusColor(liveStatus: number): string {
  if (liveStatus === 1) return BILI_PINK;
  if (liveStatus === 2) return DEFAULT_CARD_THEME.barWarn;
  return DEFAULT_CARD_THEME.textSecondary;
}

function coverBanner(coverDataUrl: string | undefined, badgeText: string, badgeBg: string) {
  if (!coverDataUrl) return null;
  return jsx('div', {
    style: `position:relative;width:100%;height:220px;border-radius:10px;overflow:hidden;margin-bottom:12px;background:url(${coverDataUrl}) center/cover no-repeat`,
    children: jsx('span', {
      style: `position:absolute;top:10px;left:10px;padding:3px 10px;border-radius:999px;background:${badgeBg};color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.4px`,
      children: badgeText,
    }),
  });
}

function formatElapsed(liveTime: number, nowMs: number, locale: Locale): string {
  if (liveTime <= 0) return '';
  const minutes = Math.max(0, Math.floor((nowMs / 1000 - liveTime) / 60));
  return minutes < 60
    ? t(locale)('minutes', { minutes })
    : t(locale)('hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export async function buildLiveStartCardHtml(
  info: LiveInfo,
  coverDataUrl: string | undefined,
  locale: Locale = 'zh-CN',
): Promise<string> {
  const T = DEFAULT_CARD_THEME;
  const name = info.uname || info.uid;
  const liveBadge = locale === 'en' ? 'LIVE' : '直播中';
  const subtitleParts = [
    info.area ? info.area : null,
    info.roomId ? `${t(locale)('liveRoom')} ${info.roomId}` : null,
  ].filter(Boolean);

  return renderToHtml(
    composeCard(
      [
        coverBanner(coverDataUrl, liveBadge, BILI_PINK),
        jsx(CardHeader, {
          title: info.title || t(locale)('started', { name }),
          subtitle: [name, ...subtitleParts].join(' · '),
        }),
        !coverDataUrl
          ? jsx('div', {
              style: 'margin:4px 0 8px',
              children: jsx('span', {
                style: `display:inline-block;padding:2px 9px;border-radius:999px;background:${BILI_PINK};color:#ffffff;font-size:11px;font-weight:700`,
                children: liveBadge,
              }),
            })
          : null,
        info.url
          ? jsx('div', {
              style: `margin-top:8px;font-size:12px;color:${T.textSecondary};word-break:break-all`,
              children: info.url,
            })
          : null,
      ],
      { width: BILI_LIVE_CARD_WIDTH },
    ),
  );
}

export async function buildLiveStartSegment(
  info: LiveInfo,
  locale: Locale = 'zh-CN',
  coverDataUrl?: string,
) {
  const text = formatLiveStart(info, locale);
  const html = await buildLiveStartCardHtml(info, coverDataUrl, locale);
  return segment.html({
    html,
    text,
    width: BILI_LIVE_CARD_WIDTH,
    backgroundColor: DEFAULT_CARD_THEME.canvas,
    fileName: 'bili-live.png',
  });
}

export async function buildRoomCardHtml(
  room: RoomInfo,
  uname: string,
  liveTime: number,
  coverDataUrl: string | undefined,
  nowMs: number = Date.now(),
  locale: Locale = 'zh-CN',
): Promise<string> {
  const T = DEFAULT_CARD_THEME;
  const statusLabel = liveStatusText(room.liveStatus, locale);
  const badgeBg = statusColor(room.liveStatus);
  const headerName = uname ? t(locale)('namedRoom', { name: uname }) : t(locale)('liveRoom');
  const elapsed = room.liveStatus === 1 ? formatElapsed(liveTime, nowMs, locale) : '';

  const chips = [
    room.area
      ? jsx(StatChip, {
          label: locale === 'en' ? 'Category' : '分区',
          value: room.area,
          accent: T.accentCpu,
        })
      : null,
    room.liveStatus === 1 && room.online > 0
      ? jsx(StatChip, {
          label: locale === 'en' ? 'Popularity' : '人气',
          value: String(room.online),
          accent: BILI_PINK,
        })
      : null,
    elapsed
      ? jsx(StatChip, {
          label: locale === 'en' ? 'Duration' : '开播时长',
          value: elapsed,
          accent: T.accentDisk,
        })
      : null,
  ].filter(Boolean);

  return renderToHtml(
    composeCard(
      [
        coverBanner(coverDataUrl, statusLabel, badgeBg),
        jsx(CardHeader, {
          title: room.title || `${headerName} ${room.roomId}`,
          subtitle: `${headerName} · #${room.roomId} · ${statusLabel}`,
        }),
        chips.length > 0
          ? jsx('div', {
              style: 'margin-top:8px',
              children: jsx(Row, { gap: 8, children: chips }),
            })
          : null,
        room.url
          ? jsx('div', {
              style: `margin-top:10px;font-size:12px;color:${T.textSecondary};word-break:break-all`,
              children: room.url,
            })
          : null,
      ],
      { width: BILI_LIVE_CARD_WIDTH },
    ),
  );
}

export async function buildRoomSegment(
  room: RoomInfo,
  uname: string,
  liveTime: number,
  coverDataUrl: string | undefined,
  nowMs: number = Date.now(),
  locale: Locale = 'zh-CN',
) {
  const text = formatRoom(room, uname, liveTime, nowMs, locale);
  const html = await buildRoomCardHtml(room, uname, liveTime, coverDataUrl, nowMs, locale);
  return segment.html({
    html,
    text,
    width: BILI_LIVE_CARD_WIDTH,
    backgroundColor: DEFAULT_CARD_THEME.canvas,
    fileName: 'bili-live.png',
  });
}
