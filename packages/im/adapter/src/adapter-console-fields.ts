/** 适配器 Console 页面字段选择项。 */
export interface AdapterConsoleFieldOption {
  readonly value: string;
  readonly label: string;
  readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
}

export type AdapterConsoleFieldType = 'string' | 'number' | 'boolean' | 'json';

/** 适配器 Console 页面字段；`env` 和 `secret` 都声明需要遮蔽的敏感字段。 */
export interface AdapterConsoleField {
  readonly key: string;
  readonly type?: AdapterConsoleFieldType;
  readonly required?: boolean;
  /** 凭据字段；由所属 Adapter 保存到 Host 私有持久库。 */
  readonly env?: boolean;
  /** 非 env 字段也要遮蔽展示（例如 PEM 内容）。 */
  readonly secret?: boolean;
  readonly label?: string;
  readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
  readonly group?: string;
  readonly groupI18n?: Readonly<Partial<Record<string, string>>>;
  readonly description?: string;
  readonly descriptionI18n?: Readonly<Partial<Record<string, string>>>;
  readonly placeholder?: string;
  readonly placeholderI18n?: Readonly<Partial<Record<string, string>>>;
  readonly options?: readonly AdapterConsoleFieldOption[];
}

/**
 * 适用于所有平台适配器账号的通用配置字段；当适配器自身未声明同名字段时由
 * `createAdapterConsoleRpc` 自动合并，保证在 Console 可配置与编辑。
 */
export const COMMON_ENDPOINT_CONSOLE_FIELDS: readonly AdapterConsoleField[] = Object.freeze([
  Object.freeze({
    key: 'commandPrefix',
    type: 'string',
    label: '命令前缀',
    labelI18n: Object.freeze({ zh: '命令前缀', en: 'Command prefix' }),
    placeholder: '/ (留空表示不限前缀)',
    placeholderI18n: Object.freeze({
      zh: '/ (留空表示不限前缀)',
      en: '/ (leave empty for no prefix)',
    }),
    description: '只把以它开头的消息当作命令（例如 /、#、$、!）；留空则本账号不限制命令前缀',
    descriptionI18n: Object.freeze({
      zh: '只把以它开头的消息当作命令（例如 /、#、$、!）；留空则本账号不限制命令前缀',
      en: 'Only messages starting with this prefix are treated as commands (e.g. /, #, $, !); leave empty to disable the prefix requirement for this account',
    }),
  }),
]);

/** 合并适配器声明字段与通用账号字段；按 `key` 去重并让适配器自有字段优先。 */
export function mergeAdapterConsoleFields(
  declared: readonly AdapterConsoleField[] | undefined,
): readonly AdapterConsoleField[] {
  const base = declared ?? [];
  const seen = new Set(base.map(field => field.key));
  return Object.freeze([
    ...base,
    ...COMMON_ENDPOINT_CONSOLE_FIELDS.filter(field => !seen.has(field.key)),
  ]);
}
