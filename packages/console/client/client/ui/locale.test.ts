import { translate } from './locale.js';

describe('translate (deprecated Chinese-keyed page text)', () => {
  it('keeps reading page and kit dictionaries with positional placeholders', () => {
    expect(translate('zh-CN', { 你好: 'Hello' }, '你好')).toBe('你好');
    expect(translate('en', { '你好 {0}': 'Hello {0}' }, '你好 {0}', 'A')).toBe('Hello A');
    expect(translate('en', undefined, '保存')).toBe('Save');
    expect(translate('en', undefined, '没有翻译')).toBe('没有翻译');
    expect(translate('en-US', undefined, '保存')).toBe('Save');
    expect(translate('zh-TW', undefined, '保存')).toBe('保存');
  });
});
