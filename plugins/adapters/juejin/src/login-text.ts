/** `juejin-login status` 命令的文案；Cookie 只来自配置 / 环境变量，这里不处理登录。 */
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { JuejinEndpointDirectory, JuejinEndpointView } from './endpoint-directory.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const t = createTranslator({ "zh-CN": localeZhCN["login-text"], en: localeEn["login-text"] });

export function loginStatusLine(endpoint: JuejinEndpointView, locale?: Locale): string {
  const id = endpoint.localId;
  const login = endpoint.login;
  const base = login.state === 'ok'
    ? t(locale)('ok', { id, name: login.userName ? `${login.userName} (uid ${login.userId})` : `uid ${login.userId}` })
    : t(locale)(login.state === 'expired' ? 'expired' : 'anonymous', { id });
  const circuit = endpoint.circuitBreaker;
  return [base, ...(circuit ? [t(locale)('circuit', { code: circuit.code })] : []), t(locale)('drafts', { count: endpoint.drafts.size })].join('\n');
}

export function loginStatusText(registry: JuejinEndpointDirectory, locale?: Locale): string {
  const endpoints = [...registry.values()];
  if (endpoints.length === 0) return t(locale)('none');
  return endpoints.map(endpoint => loginStatusLine(endpoint, locale)).join('\n\n');
}
