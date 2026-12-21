/** Draft review presentation; endpoint methods remain the approval and delivery authority. */
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { JuejinReplyDraft } from './drafts.js';
import { JuejinReviewError, type JuejinNotice } from './endpoint.js';
import type { JuejinEndpointDirectory, JuejinEndpointView } from './endpoint-directory.js';
import { JUEJIN_COMMENT_MAX_LENGTH, articleUrl } from './protocol.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const LIST_LIMIT = 10;
const t = createTranslator({ "zh-CN": localeZhCN.review, en: localeEn.review });

export interface DraftPresentation {
  readonly locale?: Locale;
  /** Bound to the current command index, owner namespace and actual chat prefix. */
  readonly formatCommand?: (localPath: string) => string | undefined;
}

/** 主动提醒的文案（新草稿 / 登录失效）。 */
export function formatNotice(notice: JuejinNotice, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  switch (notice.kind) {
    case 'draft': {
      const command = formatCommand?.('juejin-draft send');
      return [t(locale)('noticeDraft'), formatDraft(notice.draft, { locale }),
        command === undefined ? t(locale)('noticeReviewConsole') : t(locale)('noticeReview', { command: `${command} ${notice.draft.id}` })].join('\n');
    }
    case 'login_expired':
      return t(locale)('noticeExpired');
  }
}

/** 草稿所在文章的链接（Console / 列表展示）。 */
export function draftArticleUrl(draft: Pick<JuejinReplyDraft, 'articleId'>): string {
  return articleUrl(draft.articleId);
}

function excerpt(text: string, max = 60): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}
export function formatDraft(draft: JuejinReplyDraft, options: { readonly full?: boolean; readonly locale?: Locale } = {}): string {
  const { locale } = options;
  const lines = [`[${draft.id}] ${draftArticleUrl(draft)}${draft.status === 'sending' ? t(locale)('sending') : ''}${draft.interrupted ? t(locale)('interrupted') : ''}`];
  if (draft.context) lines.push(t(locale)('original', { author: draft.context.author, text: options.full ? draft.context.text : excerpt(draft.context.text) }));
  lines.push(t(locale)('reply', { text: options.full ? draft.message : excerpt(draft.message) }));
  return lines.join('\n');
}
export function findDraft(registry: JuejinEndpointDirectory, id: string): { endpoint: JuejinEndpointView; draft: JuejinReplyDraft } | undefined {
  for (const endpoint of registry.values()) {
    const draft = endpoint.drafts.get(id);
    if (draft) return { endpoint, draft };
  }
  return undefined;
}

export function draftEditUsage(presentation: DraftPresentation = {}): string {
  const command = presentation.formatCommand?.('juejin-draft edit');
  return command === undefined ? t(presentation.locale)('editRequired')
    : t(presentation.locale)('editUsage', { command, content: t(presentation.locale)('content') });
}
export function listDraftsText(registry: JuejinEndpointDirectory, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  const drafts = [...registry.values()].flatMap(endpoint => endpoint.drafts.list());
  if (drafts.length === 0) return t(locale)('empty');
  const shown = drafts.slice(-LIST_LIMIT);
  const lines = [t(locale)('list', { count: drafts.length }), ...shown.map(draft => formatDraft(draft, { locale }))];
  if (drafts.length > shown.length) lines.push(t(locale)('more', { shown: shown.length, total: drafts.length }));
  const hints: string[] = [];
  for (const [action, key] of [['send', 'sendHint'], ['edit', 'editHint'], ['drop', 'dropHint']] as const) {
    const command = formatCommand?.(`juejin-draft ${action}`);
    if (command !== undefined) hints.push(t(locale)(key, { command: `${command} <id>${action === 'edit' ? ` ${t(locale)('content')}` : ''}` }));
  }
  if (hints.length) lines.push('', hints.join('\n'));
  return lines.join('\n');
}
export function showDraftText(registry: JuejinEndpointDirectory, id: string, presentation: DraftPresentation = {}): string {
  const found = findDraft(registry, id);
  return found ? formatDraft(found.draft, { full: true, locale: presentation.locale }) : t(presentation.locale)('missing', { id });
}
export function editDraftText(registry: JuejinEndpointDirectory, id: string, message: string, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  const found = findDraft(registry, id);
  if (!found) return t(locale)('missing', { id });
  try {
    const draft = found.endpoint.editDraft(id, message);
    const command = formatCommand?.('juejin-draft send');
    return [t(locale)('edited'), formatDraft(draft, { full: true, locale }),
      ...(command === undefined ? [] : [t(locale)('approveHint', { command: `${command} ${id}` })])].join('\n');
  } catch (error) { return reviewErrorText(id, error, locale); }
}
export function discardDraftText(registry: JuejinEndpointDirectory, id: string, presentation: DraftPresentation = {}): string {
  const found = findDraft(registry, id);
  if (!found) return t(presentation.locale)('missing', { id });
  try { return t(presentation.locale)(found.endpoint.discardDraft(id) ? 'dropped' : 'missing', { id }); }
  catch (error) { return reviewErrorText(id, error, presentation.locale); }
}
export async function approveDraftText(registry: JuejinEndpointDirectory, id: string, presentation: DraftPresentation = {}): Promise<string> {
  const found = findDraft(registry, id);
  if (!found) return t(presentation.locale)('missing', { id });
  try {
    const { draft } = await found.endpoint.approveDraft(id);
    return `${t(presentation.locale)('sent', { url: draftArticleUrl(draft) })}\n${excerpt(draft.message, 120)}`;
  } catch (error) { return reviewErrorText(id, error, presentation.locale); }
}
export function reviewErrorText(id: string, error: unknown, locale?: Locale): string {
  if (!(error instanceof JuejinReviewError)) return t(locale)('failed', { id, error: error instanceof Error ? error.message : String(error) });
  switch (error.code) {
    case 'not_found': return t(locale)('missing', { id });
    case 'busy': return t(locale)('busy', { id });
    case 'send_disabled': return t(locale)('disabled');
    case 'circuit_open': return t(locale)('circuit', { id });
    case 'no_cookie': return t(locale)('cookie');
    case 'rate_limited': return t(locale)('limited', { id, seconds: Math.ceil((error.retryAfterMs ?? 0) / 1000) });
    case 'invalid_message': return t(locale)('invalid', { limit: JUEJIN_COMMENT_MAX_LENGTH });
    case 'unknown_outcome': return t(locale)('unknown', { id });
    case 'platform_error': return t(locale)('platform', { id, error: error.message });
  }
}
