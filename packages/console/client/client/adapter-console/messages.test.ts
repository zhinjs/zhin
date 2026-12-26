import { describe, expect, it } from 'vitest';
import { pickI18n } from './messages.js';

describe('pickI18n', () => {
  const original = '账号名，例如 sandbox-bot';
  const en = 'Account name, e.g. sandbox-bot';

  it.each(['zh-CN', 'zh-TW', 'zh-HK'])('keeps the Chinese original in %s when only en is translated', (locale) => {
    expect(pickI18n(locale, original, { en })).toBe(original);
  });

  it.each(['en', 'en-US'])('uses the en translation in %s', (locale) => {
    expect(pickI18n(locale, original, { en })).toBe(en);
  });

  it('falls back to the Chinese original before en in other languages', () => {
    expect(pickI18n('ja', original, { en })).toBe(original);
    expect(pickI18n('ko-KR', original, { en })).toBe(original);
  });

  it('prefers a translation for the current language', () => {
    expect(pickI18n('zh-TW', original, { 'zh-TW': '帳號名', en })).toBe('帳號名');
    expect(pickI18n('ja-JP', original, { ja: 'アカウント名', en })).toBe('アカウント名');
    expect(pickI18n('zh-CN', original, { 'zh-CN': '账号名', en })).toBe('账号名');
  });

  it('keeps the original without a translation table or a matching entry', () => {
    expect(pickI18n('en', original, undefined)).toBe(original);
    expect(pickI18n('en', original, {})).toBe(original);
    expect(pickI18n('en', undefined, { en })).toBeUndefined();
  });
});
