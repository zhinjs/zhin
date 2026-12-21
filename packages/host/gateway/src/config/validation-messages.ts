import { createTranslator, resolveLocale, type Locale } from '@zhin.js/kernel';

/** The parts of an Ajv `ErrorObject` a configuration message needs. */
export interface SchemaIssue {
  readonly keyword: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly message?: string;
}

const messages = createTranslator({
  "zh-CN": {
    type: '{field}类型应为 {type}',
    maximum: '{field}不能大于 {limit}',
    minimum: '{field}不能小于 {limit}',
    exclusiveMaximum: '{field}必须小于 {limit}',
    exclusiveMinimum: '{field}必须大于 {limit}',
    minLength: '{field}长度不能少于 {limit} 个字符',
    maxLength: '{field}长度不能超过 {limit} 个字符',
    enum: '{field}必须是以下值之一：{values}',
    const: '{field}必须等于 {value}',
    pattern: '{field}格式不符合 {pattern}',
    environmentReference: '{field}只接受数值或 {reference} 形式的环境变量引用',
    required: '缺少必填字段 {property}',
    additionalProperties: '不支持的字段 {property}',
    format: '{field}应为有效的 {format}',
    minItems: '{field}至少需要 {limit} 项',
    maxItems: '{field}最多只能有 {limit} 项',
    fallback: '{field}不满足 {keyword} 约束（{detail}）',
    field: '字段 {path} ',
  },
  en: {
    type: '{field}must be of type {type}',
    maximum: '{field}must be at most {limit}',
    minimum: '{field}must be at least {limit}',
    exclusiveMaximum: '{field}must be less than {limit}',
    exclusiveMinimum: '{field}must be greater than {limit}',
    minLength: '{field}must be at least {limit} characters long',
    maxLength: '{field}must be at most {limit} characters long',
    enum: '{field}must be one of: {values}',
    const: '{field}must equal {value}',
    pattern: '{field}must match the pattern {pattern}',
    environmentReference: '{field}accepts only a number or a {reference} environment reference',
    required: 'missing required field {property}',
    additionalProperties: 'unknown field {property}',
    format: '{field}must be a valid {format}',
    minItems: '{field}must have at least {limit} items',
    maxItems: '{field}must have at most {limit} items',
    fallback: '{field}does not satisfy {keyword} ({detail})',
    field: 'Field {path} ',
  },
});

/** Schema `pattern` of a value that may be a string only as one whole `${VAR}` reference. */
export const ENVIRONMENT_REFERENCE_SCHEMA_PATTERN = '^\\$\\{[A-Za-z_][A-Za-z0-9_]*(?::[-=][^}]*)?\\}$';

const NUMERIC_LIMITS = new Set(['maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'minLength', 'maxLength', 'minItems', 'maxItems']);

function display(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Localized text for one Ajv issue of a Plugin configuration, in the project `locale`
 * (`zh-CN` by default). `location` is the field path inside the configuration block; it is named in
 * the message so a reader sees which field is wrong without matching it to the separate path.
 */
export function formatSchemaIssue(issue: SchemaIssue, location: readonly string[], locale: Locale | unknown): string {
  const lang = resolveLocale(locale);
  const field = location.length > 0 ? messages(lang)('field', { path: location.join('.') }) : '';
  const params = issue.params;
  switch (issue.keyword) {
    case 'type': {
      const type = Array.isArray(params.type) ? params.type.join(' | ') : String(params.type);
      return messages(lang)('type', { field, type: type === 'array' ? 'list' : type });
    }
    case 'enum': {
      const allowed = Array.isArray(params.allowedValues) ? params.allowedValues.map(display).join(', ') : display(params.allowedValues);
      return messages(lang)('enum', { field, values: allowed });
    }
    case 'const':
      return messages(lang)('const', { field, value: display(params.allowedValue) });
    case 'pattern':
      // A string allowed only as a whole `${VAR}` reference (e.g. `http.port`): say so plainly.
      if (String(params.pattern) === ENVIRONMENT_REFERENCE_SCHEMA_PATTERN) {
        return messages(lang)('environmentReference', { field, reference: '${VAR}' });
      }
      return messages(lang)('pattern', { field, pattern: String(params.pattern) });
    case 'format':
      return messages(lang)('format', { field, format: String(params.format) });
    case 'required':
      return messages(lang)('required', { property: [...location, String(params.missingProperty)].join('.') });
    case 'additionalProperties':
      return messages(lang)('additionalProperties', { property: [...location, String(params.additionalProperty)].join('.') });
    default:
      if (NUMERIC_LIMITS.has(issue.keyword) && (typeof params.limit === 'number' || typeof params.limit === 'string')) {
        return messages(lang)(issue.keyword as 'maximum', { field, limit: params.limit });
      }
      return messages(lang)('fallback', { field, keyword: issue.keyword, detail: issue.message ?? issue.keyword });
  }
}
