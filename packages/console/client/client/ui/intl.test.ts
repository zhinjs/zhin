import {
  canonicalizeLocale,
  createFormatter,
  createTranslator,
  formatMessage,
  resolveLocaleChain,
} from './intl.js';

describe('@zhin.js/client next-intl style i18n (ADR 0071)', () => {
  it('resolves multi-locale BCP-47 fallback chains', () => {
    expect(canonicalizeLocale('zh_tw')).toBe('zh-TW');
    expect(resolveLocaleChain('zh-HK')).toEqual(['zh-HK', 'zh-TW', 'zh-CN', 'en']);
    expect(resolveLocaleChain('ja-JP')).toEqual(['ja-JP', 'ja', 'zh-CN', 'en']);
  });

  it('supports nested namespaces, plural, and select in browser translator', () => {
    const getT = createTranslator({
      'zh-CN': {
        acp: {
          title: 'ACP 编程协作者',
          sessions: '{count, plural, =0 {暂无会话} other {{count} 个会话}}',
        },
      },
      en: {
        acp: {
          title: 'ACP Collaborators',
          sessions: '{count, plural, =0 {No sessions} one {# session} other {# sessions}}',
        },
      },
      ja: {
        acp: {
          title: 'ACP コラボレーター',
          sessions: '{count, plural, =0 {セッションなし} other {# 件のセッション}}',
        },
      },
    });

    const tEn = getT('en-GB')('acp');
    expect(tEn('title')).toBe('ACP Collaborators');
    expect(tEn('sessions', { count: 1 })).toBe('1 session');
    expect(tEn('sessions', { count: 4 })).toBe('4 sessions');

    const tJa = getT('ja')('acp');
    expect(tJa('title')).toBe('ACP コラボレーター');
    expect(tJa('sessions', { count: 2 })).toBe('2 件のセッション');
  });

  it('formats messages safely without double interpolation and provides Intl formatter', () => {
    expect(formatMessage('Hi {name}', 'en', { name: '{name}' })).toBe('Hi {name}');
    expect(createFormatter('en').number(2048)).toBe('2,048');
  });
});
