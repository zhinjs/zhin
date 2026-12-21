import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
import { createTranslator, type Locale } from 'zhin.js/i18n';
import { PluginTaskError } from 'zhin.js/plugin-runtime';

export const adminText = createTranslator({ 'zh-CN': localeZhCN.admin, en: localeEn.admin });
export type AdminTextKey = keyof typeof localeZhCN.admin;
export function isAdminTextKey(value: unknown): value is AdminTextKey { return typeof value === 'string' && Object.hasOwn(localeZhCN.admin, value); }

/** Persist a stable presentation key; preserve legacy text for older readers. */
export function taskDetail(detailKey: AdminTextKey) { return { detailKey, detail: adminText('zh-CN')(detailKey) }; }
export function formatTaskDetail(task: { detail: string; detailKey?: AdminTextKey }, locale?: Locale): string {
  return task.detailKey ? adminText(locale)(task.detailKey) : task.detail;
}

export class LocalizedTaskError extends PluginTaskError {
  readonly messageKey: AdminTextKey;
  constructor(code: ConstructorParameters<typeof PluginTaskError>[0], messageKey: AdminTextKey) {
    super(code, adminText('zh-CN')(messageKey)); this.messageKey = messageKey;
  }
  localize(locale?: Locale): PluginTaskError { return new PluginTaskError(this.code, adminText(locale)(this.messageKey)); }
}
