/** Draft review presentation; endpoint methods remain the approval and delivery authority. */
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { BilibiliReplyDraft } from './drafts.js';
import { BilibiliReviewError, type BilibiliNotice } from './endpoint.js';
import type { BilibiliEndpointDirectory, BilibiliEndpointView } from './endpoint-directory.js';
import { BILIBILI_COMMENT_MAX_LENGTH, commentAreaLabel, commentAreaUrl } from './protocol.js';

const LIST_LIMIT = 10;
const t = createTranslator({
  "zh-CN": {
    sending: '（发送中）',
    interrupted: '（上次发送中断，可能已经发出，请先到 B 站确认）',
    noticeDraft: 'B 站有一条新评论回复等你审批：',
    noticeReview: '去 Console「评论审批」页处理，或：{command}',
    noticeReviewConsole: '去 Console「评论审批」页处理',
    noticeExpired: 'B 站登录已失效，暂时无法发送评论。请在 Console「评论审批」页扫码重新登录。',
    noticeExpiredConfig: 'B 站登录已失效（Cookie 来自配置 / 环境变量）。请更新环境变量，或去掉它后在 Console「评论审批」页扫码登录。',
    noticeLoggedIn: 'B 站扫码登录成功：{name}',
    original: '  原评论 {author}：{text}',
    reply: '  拟回复：{text}',
    empty: '没有待审的 B 站评论草稿',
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
    sent: '已发到 B 站：{url}',
    failed: '草稿 {id} 操作失败：{error}',
    busy: '草稿 {id} 正在发送，请稍等',
    disabled: '当前 sendMode 为 off，已禁止出站',
    circuit: 'B 站风控熔断，草稿 {id} 已保留未发。请到网页端确认账号状态，处理后重启插件。',
    cookie: 'B 站未登录或登录已失效，无法发送（草稿已保留）。请在 Console「评论审批」页扫码登录，或用 bili-login 扫码。',
    limited: '发得太快了，请 {seconds} 秒后再发（草稿 {id} 已保留）',
    invalid: '草稿内容不合法：回复不能为空，且不能超过 {limit} 个字符。',
    platform: 'B 站返回错误，草稿 {id} 已保留：{error}',
  },
  en: {
    sending: ' (sending)',
    interrupted: ' (last send was interrupted and may have been posted; check Bilibili first)',
    noticeDraft: 'A new Bilibili comment reply is waiting for your approval:',
    noticeReview: 'Review it on the Console "Comment review" page, or: {command}',
    noticeReviewConsole: 'Review it on the Console "Comment review" page',
    noticeExpired: 'Your Bilibili login has expired, so replies cannot be posted. Scan the QR code again on the Console "Comment review" page.',
    noticeExpiredConfig: 'Your Bilibili login has expired (cookie from config or environment). Update the environment variables, or remove them and scan the QR code on the Console "Comment review" page.',
    noticeLoggedIn: 'Signed in to Bilibili: {name}',
    original: '  Original comment by {author}: {text}',
    reply: '  Proposed reply: {text}',
    empty: 'No Bilibili comment drafts are awaiting review.',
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
    sent: 'Posted to Bilibili: {url}',
    failed: 'Draft {id} operation failed: {error}',
    busy: 'Draft {id} is being sent. Please wait.',
    disabled: 'Outbound messages are disabled because sendMode is off.',
    circuit: 'Bilibili risk controls stopped this endpoint. Draft {id} is retained and was not sent. Check the account on the website, resolve the issue, then restart the plugin.',
    cookie: 'Not signed in to Bilibili or the login expired, so the draft was kept unsent. Scan the QR code on the Console "Comment review" page or with bili-login.',
    limited: 'Sending too quickly. Try again after {seconds} seconds; draft {id} is retained.',
    invalid: 'Invalid draft: replies must be nonempty and at most {limit} characters.',
    platform: 'Bilibili returned an error; draft {id} is retained: {error}',
  },
});

export interface DraftPresentation {
  readonly locale?: Locale;
  /** Bound to the current command index, owner namespace and actual chat prefix. */
  readonly formatCommand?: (localPath: string) => string | undefined;
}

/** 主动提醒的文案（新草稿 / 登录失效 / 登录成功）。 */
export function formatNotice(notice: BilibiliNotice, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  switch (notice.kind) {
    case 'draft': {
      const command = formatCommand?.('bili-draft send');
      return [t(locale)('noticeDraft'), formatDraft(notice.draft, { locale }),
        command === undefined ? t(locale)('noticeReviewConsole') : t(locale)('noticeReview', { command: `${command} ${notice.draft.id}` })].join('\n');
    }
    case 'login_expired':
      return t(locale)(notice.source === 'config' ? 'noticeExpiredConfig' : 'noticeExpired');
    case 'login_ok':
      return t(locale)('noticeLoggedIn', { name: notice.uname ? `${notice.uname} (uid ${notice.mid})` : `uid ${notice.mid}` });
  }
}

/** 给 Console 用的草稿链接。 */
export function draftCommentUrl(draft: Pick<BilibiliReplyDraft, 'oid' | 'parent' | 'type' | 'dynamicId'>): string {
  return commentAreaUrl(draft, draft.parent);
}

/** 草稿所在评论区的简短标签（`av123` / `cv456` / `dynamic 789`）。 */
export function draftResourceLabel(draft: Pick<BilibiliReplyDraft, 'oid' | 'type' | 'dynamicId'>): string {
  return commentAreaLabel(draft);
}

function excerpt(text: string, max = 60): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}
function commentUrl(draft: Pick<BilibiliReplyDraft, 'oid' | 'type' | 'dynamicId'>, rpid: string): string {
  return commentAreaUrl(draft, rpid);
}
export function formatDraft(draft: BilibiliReplyDraft, options: { readonly full?: boolean; readonly locale?: Locale } = {}): string {
  const { locale } = options;
  const lines = [`[${draft.id}] ${commentUrl(draft, draft.parent)}${draft.status === 'sending' ? t(locale)('sending') : ''}${draft.interrupted ? t(locale)('interrupted') : ''}`];
  if (draft.context) lines.push(t(locale)('original', { author: draft.context.author, text: options.full ? draft.context.text : excerpt(draft.context.text) }));
  lines.push(t(locale)('reply', { text: options.full ? draft.message : excerpt(draft.message) }));
  return lines.join('\n');
}
export function findDraft(registry: BilibiliEndpointDirectory, id: string): { endpoint: BilibiliEndpointView; draft: BilibiliReplyDraft } | undefined {
  for (const endpoint of registry.values()) {
    const draft = endpoint.drafts.get(id);
    if (draft) return { endpoint, draft };
  }
  return undefined;
}

export function draftEditUsage(presentation: DraftPresentation = {}): string {
  const command = presentation.formatCommand?.('bili-draft edit');
  return command === undefined ? t(presentation.locale)('editRequired')
    : t(presentation.locale)('editUsage', { command, content: t(presentation.locale)('content') });
}
export function listDraftsText(registry: BilibiliEndpointDirectory, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  const drafts = [...registry.values()].flatMap(endpoint => endpoint.drafts.list());
  if (drafts.length === 0) return t(locale)('empty');
  const shown = drafts.slice(-LIST_LIMIT);
  const lines = [t(locale)('list', { count: drafts.length }), ...shown.map(draft => formatDraft(draft, { locale }))];
  if (drafts.length > shown.length) lines.push(t(locale)('more', { shown: shown.length, total: drafts.length }));
  const hints: string[] = [];
  for (const [action, key] of [['send', 'sendHint'], ['edit', 'editHint'], ['drop', 'dropHint']] as const) {
    const command = formatCommand?.(`bili-draft ${action}`);
    if (command !== undefined) hints.push(t(locale)(key, { command: `${command} <id>${action === 'edit' ? ` ${t(locale)('content')}` : ''}` }));
  }
  if (hints.length) lines.push('', hints.join('\n'));
  return lines.join('\n');
}
export function showDraftText(registry: BilibiliEndpointDirectory, id: string, presentation: DraftPresentation = {}): string {
  const found = findDraft(registry, id);
  return found ? formatDraft(found.draft, { full: true, locale: presentation.locale }) : t(presentation.locale)('missing', { id });
}
export function editDraftText(registry: BilibiliEndpointDirectory, id: string, message: string, presentation: DraftPresentation = {}): string {
  const { locale, formatCommand } = presentation;
  const found = findDraft(registry, id);
  if (!found) return t(locale)('missing', { id });
  try {
    const draft = found.endpoint.editDraft(id, message);
    const command = formatCommand?.('bili-draft send');
    return [t(locale)('edited'), formatDraft(draft, { full: true, locale }),
      ...(command === undefined ? [] : [t(locale)('approveHint', { command: `${command} ${id}` })])].join('\n');
  } catch (error) { return reviewErrorText(id, error, locale); }
}
export function discardDraftText(registry: BilibiliEndpointDirectory, id: string, presentation: DraftPresentation = {}): string {
  const found = findDraft(registry, id);
  if (!found) return t(presentation.locale)('missing', { id });
  try { return t(presentation.locale)(found.endpoint.discardDraft(id) ? 'dropped' : 'missing', { id }); }
  catch (error) { return reviewErrorText(id, error, presentation.locale); }
}
export async function approveDraftText(registry: BilibiliEndpointDirectory, id: string, presentation: DraftPresentation = {}): Promise<string> {
  const found = findDraft(registry, id);
  if (!found) return t(presentation.locale)('missing', { id });
  try {
    const { draft, rpid } = await found.endpoint.approveDraft(id);
    return `${t(presentation.locale)('sent', { url: commentUrl(draft, rpid) })}\n${excerpt(draft.message, 120)}`;
  } catch (error) { return reviewErrorText(id, error, presentation.locale); }
}
export function reviewErrorText(id: string, error: unknown, locale?: Locale): string {
  if (!(error instanceof BilibiliReviewError)) return t(locale)('failed', { id, error: error instanceof Error ? error.message : String(error) });
  switch (error.code) {
    case 'not_found': return t(locale)('missing', { id });
    case 'busy': return t(locale)('busy', { id });
    case 'send_disabled': return t(locale)('disabled');
    case 'circuit_open': return t(locale)('circuit', { id });
    case 'no_cookie': return t(locale)('cookie');
    case 'rate_limited': return t(locale)('limited', { id, seconds: Math.ceil((error.retryAfterMs ?? 0) / 1000) });
    case 'invalid_message': return t(locale)('invalid', { limit: BILIBILI_COMMENT_MAX_LENGTH });
    case 'platform_error': return t(locale)('platform', { id, error: error.message });
  }
}
