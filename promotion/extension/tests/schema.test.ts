import { describeLimit, field, validate } from '../core/schema.js';

describe('schema validation', () => {
  const schema = [field.title({ min: 5, max: 10 }), field.summary({ max: 4 }), field.tags({ minItems: 1, maxItems: 2 }), field.cover({ required: true }), field.body()];

  it('errors on editor fields, warns on publish-dialog fields', () => {
    const issues = validate(schema, { title: '一二三', summary: '一二三四五', tags: [], cover: '', body: 'x' }, '某平台');
    expect(issues).toEqual([
      { key: 'title', level: 'error', text: '标题 3 字，某平台至少 5 字' },
      { key: 'summary', level: 'warn', text: '摘要 5 字，超过某平台上限 4 字' },
      { key: 'tags', level: 'warn', text: '标签 0 个，某平台至少要 1 个' },
      { key: 'cover', level: 'warn', text: '封面图不能为空' },
    ]);
  });

  it('counts emoji as one character and describes limits', () => {
    expect(validate([field.title({ max: 2 })], { title: '👋👋' })).toEqual([]);
    expect(describeLimit(field.title({ min: 5, max: 100 }))).toBe('5~100 字');
    expect(describeLimit(field.tags({ minItems: 1 }))).toBe('至少 1 个');
  });
});
