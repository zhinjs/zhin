/** 适配器 schema.json 的说明文字约定：`description` 写中文，英文放 `x-i18n.en.description`。 */

const CHINESE = /\p{Script=Han}/u;
/** 这些键下面是数据或译文，不是子 Schema。 */
const DATA_KEYWORDS = new Set(['x-i18n', 'x-zhin-config', 'default', 'const', 'enum', 'examples']);
/** 这些键下面按名字存放子 Schema，名字可以与关键字同名（如字段就叫 `description`）。 */
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions']);

/**
 * @param {unknown} schema 适配器的 JSON Schema
 * @returns {string[]} 每个缺中文或缺英文的说明一条，带 JSON Pointer 路径
 */
export function adapterSchemaLanguageIssues(schema) {
  const issues = [];
  visit(schema, '');
  return issues;

  function visit(node, pointer) {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${pointer}/${index}`));
      return;
    }
    if (!node || typeof node !== 'object') return;
    const english = node['x-i18n']?.en?.description;
    if (node.description !== undefined || english !== undefined) {
      if (typeof node.description !== 'string' || !CHINESE.test(node.description)) {
        issues.push(`schema.json#${pointer}: description must be Chinese; keep the English text in x-i18n.en.description`);
      }
      if (typeof english !== 'string' || !english.trim()) {
        issues.push(`schema.json#${pointer}: missing English x-i18n.en.description`);
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (DATA_KEYWORDS.has(key) || !value || typeof value !== 'object') continue;
      if (SCHEMA_MAPS.has(key)) {
        for (const [name, child] of Object.entries(value)) visit(child, `${pointer}/${key}/${name}`);
      } else visit(value, `${pointer}/${key}`);
    }
  }
}
