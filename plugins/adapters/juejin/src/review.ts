/** Draft review presentation; endpoint methods remain the approval and delivery authority. */
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { JuejinReplyDraft } from './drafts.js';
import { JuejinReviewError, type JuejinNotice } from './endpoint.js';
import type { JuejinEndpointDirectory, JuejinEndpointView } from './endpoint-directory.js';
import { JUEJIN_COMMENT_MAX_LENGTH, articleUrl } from './protocol.js';

const LIST_LIMIT = 10;
const t = createTranslator({
  "zh-CN": {
    sending: '（发送中）',
    interrupted: '（上次发送结果未知，可能已经发出，请先到掘金确认）',
    noticeDraft: '掘金有一条新评论回复等你审批：',
    noticeReview: '去 Console「掘金评论审批」页处理，或：{command}',
    noticeReviewConsole: '去 Console「掘金评论审批」页处理',
    noticeExpired: '掘金登录已失效（Cookie 来自配置 / 环境变量），暂时无法发送评论。请更新 Cookie 后重启。',
    original: '  原评论 {author}：{text}',
    reply: '  拟回复：{text}',
    empty: '没有待审的掘金评论草稿',
    more: '（只显示最新 {shown} 条，共 {total} 条）',
    list: '待审草稿 {count} 条：',
    sendHint: '发送：{command}',
    editHint: '改写：{command}',
    dropHint: '丢弃：{command}',
    content: '<新内容>',
    editUsage: '用法：{command} <id> {content}',
    editRequired: '请提供草稿的新内容。当前环境无法确定改写指令的调用方式。',
    missing: '找不到草稿 {id}',
    edited: '已改写，还没发出：',
    approveHint: '确认无误后：{command}',
    dropped: '已丢弃草稿 {id}（未发送）',
    sent: '已发到掘金：{url}',
    failed: '草稿 {id} 操作失败：{error}',
    busy: '草稿 {id} 正在发送，请稍等',
    disabled: '当前不允许出站（sendMode 为 off，或文章已不在白名单）',
    circuit: '掘金风控熔断，草稿 {id} 已保留未发。请到网页端确认账号状态，处理后重启插件。',
    cookie: '掘金未登录或登录已失效，无法发送（草稿已保留）。请更新 JUEJIN_COOKIE 后重启。',
    limited: '发得太快了，请 {seconds} 秒后再发（草稿 {id} 已保留）',
    invalid: '草稿内容不合法：回复不能为空，且不能超过 {limit} 个字符。',
    unknown: '掘金没有确认结果，草稿 {id} 可能已经发出。请先到文章评论区确认，再决定重发或丢弃。',
    platform: '掘金返回错误，草稿 {id} 已保留：{error}',
  },
  en: {
    sending: ' (sending)',
    interrupted: ' (last send outcome is unknown and may have been posted; check Juejin first)',
    noticeDraft: 'A new Juejin comment reply is waiting for your approval:',
    noticeReview: 'Review it on the Console "Juejin comment review" page, or: {command}',
    noticeReviewConsole: 'Review it on the Console "Juejin comment review" page',
    noticeExpired: 'Your Juejin login has expired (cookie from config or environment), so replies cannot be posted. Update the cookie and restart.',
    original: '  Original comment by {author}: {text}',
    reply: '  Proposed reply: {text}',
    empty: 'No Juejin comment drafts are awaiting review.',
    more: '(Showing the latest {shown} of {total} drafts)',
    list: '{count} drafts awaiting review:',
    sendHint: 'Send: {command}',
    editHint: 'Edit: {command}',
    dropHint: 'Discard: {command}',
    content: '<new content>',
    editUsage: 'Usage: {command} <id> {content}',
    editRequired: 'Provide new draft text. The edit command invocation is unavailable in this environment.',
    missing: 'Draft {id} was not found.',
    edited: 'Updated; not sent yet:',
    approveHint: 'After reviewing, approve with: {command}',
    dropped: 'Draft {id} discarded without sending.',
    sent: 'Posted to Juejin: {url}',
    failed: 'Draft {id} operation failed: {error}',
    busy: 'Draft {id} is being sent. Please wait.',
    disabled: 'Outbound is not allowed (sendMode is off, or the article is no longer whitelisted).',
    circuit: 'Juejin risk controls stopped this endpoint. Draft {id} is retained and was not sent. Check the account on the website, resolve the issue, then restart the plugin.',
    cookie: 'Not signed in to Juejin or the login expired, so the draft was kept unsent. Update JUEJIN_COOKIE and restart.',
    limited: 'Sending too quickly. Try again after {seconds} seconds; draft {id} is retained.',
    invalid: 'Invalid draft: replies must be nonempty and at most {limit} characters.',
    unknown: 'Juejin did not confirm the result; draft {id} may already be posted. Check the article comments before resending or discarding.',
    platform: 'Juejin returned an error; draft {id} is retained: {error}',
  },
});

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
