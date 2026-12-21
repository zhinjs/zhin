/** `bili-login` 命令的文案；扫码与凭据保存仍由 endpoint 负责。 */
import { formatDateTime } from 'zhin.js';
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { BilibiliEndpointDirectory, BilibiliEndpointView } from './endpoint-directory.js';

const t = createTranslator({
  "zh-CN": {
    none: 'B 站适配器还没有启动',
    pick: '有多个账号：{ids}。请在命令后写上账号名',
    missing: '找不到账号 {id}',
    ok: '[{id}] 已登录：{name}（{source}）',
    expired: '[{id}] 登录已失效，请重新扫码',
    anonymous: '[{id}] 未登录（只读轮询公开评论，无法发送）',
    sourceConfig: 'Cookie 来自配置 / 环境变量',
    sourceQr: '扫码登录',
    expires: '，{date} 过期',
    drafts: '待审草稿 {count} 条',
    privateOnly: '登录二维码只能在私聊里发，避免别人看到。请私聊机器人再试，或用 Console「评论审批」页',
    configOk: '[{id}] 已用配置里的 Cookie 登录，无需扫码。要改用扫码，请先去掉 sessdata / biliJct 配置',
    scan: '用 B 站 App 扫码登录（约 3 分钟内有效，登录后凭据只存在本机数据目录）：',
    failed: '获取二维码失败：{error}',
    after: '扫码后发 {command} 查看结果',
  },
  en: {
    none: 'The Bilibili adapter has not started.',
    pick: 'Several accounts are configured: {ids}. Add the account name to the command.',
    missing: 'Account {id} was not found.',
    ok: '[{id}] Signed in: {name} ({source})',
    expired: '[{id}] Login expired; scan the QR code again.',
    anonymous: '[{id}] Not signed in (public comments are read-only; sending is unavailable).',
    sourceConfig: 'cookie from config or environment',
    sourceQr: 'QR login',
    expires: ', expires {date}',
    drafts: '{count} drafts awaiting review',
    privateOnly: 'The login QR code is only sent in private chats so others cannot see it. Message the bot privately or use the Console "Comment review" page.',
    configOk: '[{id}] Already signed in with the configured cookie. Remove sessdata / biliJct from the config to use QR login instead.',
    scan: 'Scan with the Bilibili app to sign in (valid for about 3 minutes; credentials stay in the local data directory):',
    failed: 'Could not get a QR code: {error}',
    after: 'After scanning, send {command} to check the result.',
  },
});

export function pickLoginEndpoint(registry: BilibiliEndpointDirectory, id: string | undefined, locale?: Locale): BilibiliEndpointView | string {
  if (id) return registry.get(id) ?? t(locale)('missing', { id });
  const endpoints = [...registry.values()];
  if (endpoints.length === 0) return t(locale)('none');
  if (endpoints.length > 1) return t(locale)('pick', { ids: endpoints.map(endpoint => endpoint.localId).join(', ') });
  return endpoints[0]!;
}

export function loginStatusLine(endpoint: BilibiliEndpointView, locale?: Locale): string {
  const id = endpoint.localId;
  const login = endpoint.login;
  const base = login.state === 'ok'
    ? t(locale)('ok', {
      id,
      name: login.uname ? `${login.uname} (uid ${login.mid})` : `uid ${login.mid}`,
      source: t(locale)(login.source === 'config' ? 'sourceConfig' : 'sourceQr'),
    }) + (login.expiresAt ? t(locale)('expires', { date: formatDateTime(login.expiresAt, locale, { part: 'date' }) }) : '')
    : t(locale)(login.state === 'expired' ? 'expired' : 'anonymous', { id });
  return `${base}\n${t(locale)('drafts', { count: endpoint.drafts.size })}`;
}

export function loginStatusText(registry: BilibiliEndpointDirectory, locale?: Locale): string {
  const endpoints = [...registry.values()];
  if (endpoints.length === 0) return t(locale)('none');
  return endpoints.map(endpoint => loginStatusLine(endpoint, locale)).join('\n\n');
}

export type LoginStartResult =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'qr'; readonly text: string; readonly image: string; readonly hint?: string };

export async function startLoginForChat(
  registry: BilibiliEndpointDirectory,
  options: { readonly id?: string; readonly locale?: Locale; readonly isPrivate: boolean; readonly statusCommand?: string },
): Promise<LoginStartResult> {
  const { locale } = options;
  if (!options.isPrivate) return { kind: 'text', text: t(locale)('privateOnly') };
  const endpoint = pickLoginEndpoint(registry, options.id, locale);
  if (typeof endpoint === 'string') return { kind: 'text', text: endpoint };
  if (endpoint.login.state === 'ok' && endpoint.login.source === 'config') {
    return { kind: 'text', text: t(locale)('configOk', { id: endpoint.localId }) };
  }
  const qr = await endpoint.startQrLogin();
  if (!qr.image || (qr.state !== 'waiting' && qr.state !== 'scanned')) {
    return { kind: 'text', text: t(locale)('failed', { error: qr.error ?? qr.state }) };
  }
  return {
    kind: 'qr',
    text: t(locale)('scan'),
    image: qr.image,
    ...(options.statusCommand ? { hint: t(locale)('after', { command: options.statusCommand }) } : {}),
  };
}
