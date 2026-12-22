import {
  canonicalizeLocale,
  createFormatter,
  createTranslator,
  formatDateTime,
  formatList,
  formatMessage,
  projectLocale,
  projectLocaleToken,
  queryLocale,
  resolveLocaleChain,
} from '../src/i18n.js';
import type { PluginId, RuntimeSnapshot } from '../src/index.js';

describe('isomorphic next-intl core (ADR 0071)', () => {
  it('canonicalizes BCP-47 tags and computes deterministic fallback chains', () => {
    expect(canonicalizeLocale('zh_cn')).toBe('zh-CN');
    expect(canonicalizeLocale('zh-Hant-TW')).toBe('zh-TW');
    expect(canonicalizeLocale('EN-gb')).toBe('en-GB');
    expect(canonicalizeLocale('ja')).toBe('ja');
    expect(canonicalizeLocale('not a locale!')).toBeUndefined();

    expect(resolveLocaleChain('zh-HK')).toEqual(['zh-HK', 'zh-TW', 'zh-CN', 'en']);
    expect(resolveLocaleChain('en-GB')).toEqual(['en-GB', 'en', 'zh-CN']);
    expect(resolveLocaleChain('ja-JP')).toEqual(['ja-JP', 'ja', 'zh-CN', 'en']);
  });

  it('formats named placeholders, plural, and select without double-interpolating user input', () => {
    expect(formatMessage('Hello {name}', 'en', { name: '{name}<script>' })).toBe('Hello {name}<script>');
    expect(formatMessage(
      '{count, plural, =0 {No sessions} one {# session} other {# sessions}}',
      'en',
      { count: 0 },
    )).toBe('No sessions');
    expect(formatMessage(
      '{count, plural, =0 {No sessions} one {# session} other {# sessions}}',
      'en',
      { count: 1 },
    )).toBe('1 session');
    expect(formatMessage(
      '{count, plural, =0 {No sessions} one {# session} other {# sessions}}',
      'en',
      { count: 3 },
    )).toBe('3 sessions');
    expect(formatMessage(
      '{state, select, running {运行中} idle {空闲} other {未知}}',
      'zh-CN',
      { state: 'running' },
    )).toBe('运行中');
  });

  it('supports nested namespaces, multi-locale fallback chains, and missing-key safety', () => {
    const getT = createTranslator({
      'zh-CN': {
        workbench: {
          title: 'ACP 协作者',
          count: '{count, plural, =0 {暂无会话} other {{count} 个会话}}',
        },
      },
      'zh-TW': {
        workbench: {
          title: 'ACP 協作者',
        },
      },
      en: {
        workbench: {
          title: 'ACP Collaborators',
          count: '{count, plural, =0 {No sessions} one {# session} other {# sessions}}',
        },
      },
      ja: {
        workbench: {
          title: 'ACP コラボレーター',
          count: '{count, plural, =0 {セッションなし} other {# 件のセッション}}',
        },
      },
    });

    // zh-HK cascades zh-HK -> zh-TW (hits title) -> zh-CN (hits count)
    const tHk = getT('zh-HK', 'workbench');
    expect(tHk('title')).toBe('ACP 協作者');
    expect(tHk('count', { count: 2 })).toBe('2 个会话');
    expect(tHk.has('title')).toBe(true);

    // ja-JP cascades to ja
    const tJa = getT('ja-JP', 'workbench');
    expect(tJa('title')).toBe('ACP コラボレーター');
    expect(tJa('count', { count: 5 })).toBe('5 件のセッション');

    // en-GB cascades to en
    const tEn = getT('en-GB', 'workbench');
    expect(tEn('count', { count: 1 })).toBe('1 session');
  });

  it('provides native Intl formatter helpers', () => {
    const fmt = createFormatter('en');
    expect(fmt.number(1234)).toBe('1,234');
    expect(fmt.dateTime(Number.NaN)).toBe('-');
  });

  it('throws on missing placeholder in strict mode', () => {
    const getT = createTranslator({
      'zh-CN': { count: '{count} 项' },
      en: { count: '{count} items ({count})' },
    }, { strict: true });
    expect(() => getT('en')('count')).toThrow('Missing message value');
    expect(getT(undefined)('count', { count: 2 })).toBe('2 项');
  });
});

describe('formatDateTime (#1250 cli-datetime-us-locale)', () => {
  const at = Date.UTC(2026, 10, 14, 16, 15, 56);
  it('is YYYY-MM-DD HH:mm:ss, 24-hour, in both languages', () => {
    expect(formatDateTime(at, 'zh-CN', { timeZone: 'Asia/Shanghai' })).toBe('2026-11-15 00:15:56');
    expect(formatDateTime(at, 'en', { timeZone: 'Asia/Shanghai' })).toBe('2026-11-15 00:15:56');
    expect(formatDateTime(new Date(Date.UTC(2026, 10, 16, 13, 0, 0)), 'zh-CN', { timeZone: 'UTC' })).toBe('2026-11-16 13:00:00');
    expect(formatDateTime(at, undefined, { timeZone: 'UTC', part: 'date' })).toBe('2026-11-14');
    expect(formatDateTime(at, undefined, { timeZone: 'UTC', part: 'time' })).toBe('16:15:56');
    expect(formatDateTime(Number.NaN)).toBe('-');
    expect(formatDateTime(at)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u);
  });
});

describe('formatList (#1250 batch 77)', () => {
  it('joins with the language separator and never adds a conjunction', () => {
    expect(formatList('zh-CN', ['甲', '乙', '丙'])).toBe('甲、乙、丙');
    expect(formatList('ja', ['甲', '乙', '丙'])).toBe('甲、乙、丙');
    expect(formatList('en', ['a', 'b', 'c'])).toBe('a, b, c');
    expect(formatList(undefined, ['甲', '乙'])).toBe('甲、乙');
    expect(formatList('en', [])).toBe('');
    expect(formatList('en', ['only'])).toBe('only');
    expect(formatList('zh-CN', new Set(['x', 'y']))).toBe('x、y');
  });

  it('has comma and semicolon separators for phrases and clauses', () => {
    expect(formatList('zh-CN', ['a', 'b'], { separator: 'comma' })).toBe('a，b');
    expect(formatList('en', ['a', 'b'], { separator: 'comma' })).toBe('a, b');
    expect(formatList('zh-CN', ['a', 'b'], { separator: 'semicolon' })).toBe('a；b');
    expect(formatList('en', ['a', 'b'], { separator: 'semicolon' })).toBe('a; b');
  });
});

describe('queryLocale (#1250 batch 77)', () => {
  const query = (search: string) => new URLSearchParams(search);
  it('falls back when absent and accepts valid BCP-47 locales', () => {
    expect(queryLocale(query(''))).toBe('zh-CN');
    expect(queryLocale(query(''), 'en')).toBe('en');
    expect(queryLocale(query('locale=en'))).toBe('en');
    expect(queryLocale(query('locale=zh-CN'), 'en')).toBe('zh-CN');
    expect(queryLocale(query('locale=ja'))).toBe('ja');
    expect(queryLocale(query('locale=en-US'))).toBe('en-US');
  });

  it('rejects malformed, empty and repeated values', () => {
    expect(queryLocale(query('locale=bad locale!'))).toBeUndefined();
    expect(queryLocale(query('locale='))).toBeUndefined();
    expect(queryLocale(query('locale=en&locale=en'))).toBeUndefined();
  });
});

describe('projectLocale (#1250 batch 77)', () => {
  const root = 'root' as PluginId;
  const snapshot = (resource: unknown, config: unknown): RuntimeSnapshot => ({
    generation: 1, root, tree: new Map(), capabilities: new Map(), projections: new Map(),
    config: new Map([[root, config]]),
    resources: new Map([[root, new Map(resource === undefined ? [] : [[projectLocaleToken.id, resource]])]]),
  });
  it('prefers the projected project language, then the Root configuration, then the default', () => {
    expect(projectLocale(snapshot('en', { locale: 'zh-CN' }))).toBe('en');
    expect(projectLocale(snapshot(undefined, { locale: 'en' }))).toBe('en');
    expect(projectLocale(snapshot(undefined, { locale: 'ja' }))).toBe('ja');
    expect(projectLocale(snapshot(undefined, { locale: 'not valid!' }))).toBe('zh-CN');
    expect(projectLocale(snapshot(undefined, undefined))).toBe('zh-CN');
  });
});

describe('createMessages (deprecated bilingual catalog)', () => {
  it('keeps the bilingual catalog API working on the open locale set', async () => {
    const { createMessages } = await import('../src/i18n.js');
    const t = createMessages({ hi: { 'zh-CN': '你好，{name}', en: 'Hi, {name}' } });
    expect(t('zh-CN', 'hi', { name: 'A' })).toBe('你好，A');
    expect(t('zh-TW', 'hi', { name: 'A' })).toBe('你好，A');
    expect(t('en', 'hi', { name: 'A' })).toBe('Hi, A');
    expect(t('ja', 'hi', { name: 'A' })).toBe('Hi, A');
    expect(t(undefined, 'hi', { name: 'A' })).toBe('你好，A');
    expect(() => t('en', 'hi')).toThrow(/Missing message value: name/);
    expect(() => createMessages({ bad: { 'zh-CN': '{a}', en: '{b}' } })).toThrow(/Invalid bilingual/);
  });
});
