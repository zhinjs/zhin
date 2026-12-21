import { createTranslator, resolveLocale, type Locale } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

/** The parts of an Ajv `ErrorObject` a configuration message needs. */
export interface SchemaIssue {
  readonly keyword: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly message?: string;
}

const messages = createTranslator({ "zh-CN": localeZhCN.config["validation-messages"], en: localeEn.config["validation-messages"] });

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
