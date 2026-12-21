/** `bili-login` 命令的文案；扫码与凭据保存仍由 endpoint 负责。 */
import { formatDateTime } from 'zhin.js';
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { BilibiliEndpointDirectory, BilibiliEndpointView } from './endpoint-directory.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const t = createTranslator({ "zh-CN": localeZhCN["login-text"], en: localeEn["login-text"] });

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
