import {
  capabilityId,
  childPluginId,
  createCapabilityContext,
  defineLocale,
  getLocaleIndex,
  localeFeature,
  localeFeatureId,
  LocaleIndex,
  rootPluginId,
  type CapabilitySlot,
  type LocaleCatalogDefinition,
  type PluginId,
  type PluginNodeSnapshot,
  type RuntimeSnapshot,
} from '../src/index.js';

function makePluginNode(id: PluginId, parent?: PluginId): PluginNodeSnapshot {
  return Object.freeze({
    id,
    instanceKey: id,
    packageName: id,
    packageRoot: `/tmp/${id}`,
    ...(parent ? { parent } : {}),
    children: Object.freeze([]),
  });
}

function makeSlot(owner: PluginId, def: LocaleCatalogDefinition): CapabilitySlot<LocaleCatalogDefinition> {
  const localName = def.locale.toLowerCase();
  return Object.freeze({
    id: capabilityId(owner, localeFeatureId, localName),
    owner,
    feature: localeFeatureId,
    localName,
    source: `/tmp/${owner}/locales/${def.locale}.json`,
    definition: def,
  });
}

function makeSnapshot(
  treeEntries: readonly PluginNodeSnapshot[],
  slots: readonly CapabilitySlot<LocaleCatalogDefinition>[],
  rootLocale = 'zh-CN',
): RuntimeSnapshot {
  const root = rootPluginId();
  const tree = new Map<PluginId, PluginNodeSnapshot>();
  const config = new Map<PluginId, unknown>();
  const resources = new Map<PluginId, ReadonlyMap<never, unknown>>();
  for (const node of treeEntries) {
    tree.set(node.id, node);
    config.set(node.id, node.id === root ? { locale: rootLocale } : {});
    resources.set(node.id, new Map());
  }
  const baseSnapshot: RuntimeSnapshot = {
    generation: 1,
    root,
    tree,
    config,
    resources,
    capabilities: new Map(slots.map((s) => [s.id, s])),
    projections: new Map(),
  };
  const index = new LocaleIndex(slots, baseSnapshot);
  return {
    ...baseSnapshot,
    projections: new Map([[localeFeatureId, index]]),
  };
}

describe('built-in localeFeature & LocaleIndex (ADR 0071 Phase 2)', () => {
  const root = rootPluginId();
  const parent = childPluginId(root, 'suite');
  const child = childPluginId(parent, 'sub');

  const nodes = [
    makePluginNode(root),
    makePluginNode(parent, root),
    makePluginNode(child, parent),
  ];

  const slots = [
    makeSlot(root, defineLocale('zh-CN', {
      common: { ok: '确定', cancel: '取消' },
      title: '根插件标题',
      items: '{count, plural, =0 {暂无条目} other {{count} 条}}',
    })),
    makeSlot(root, defineLocale('en', {
      common: { ok: 'OK', cancel: 'Cancel' },
      title: 'Root Title',
      items: '{count, plural, =0 {No items} one {# item} other {# items}}',
    })),
    makeSlot(parent, defineLocale('zh-CN', {
      title: '父插件标题',
      parentOnly: '来自父插件：{name}',
    })),
    makeSlot(parent, defineLocale('en', {
      title: 'Parent Title',
      parentOnly: 'From parent: {name}',
    })),
    makeSlot(child, defineLocale('zh-CN', {
      title: '子插件标题',
      childOnly: '子插件专属',
    })),
    makeSlot(child, defineLocale('en', {
      title: 'Child Title',
      childOnly: 'Child Only',
    })),
    makeSlot(child, defineLocale('ja', {
      title: '子プラグイン',
    })),
  ];

  it('lets locales/ files win over addLocale on the same key whatever the slot order', () => {
    const fileSlot = makeSlot(root, defineLocale('zh-CN', { title: '文件', fileOnly: '只在文件' }));
    const setupSlot: CapabilitySlot<LocaleCatalogDefinition> = Object.freeze({
      ...makeSlot(root, defineLocale('zh-CN', { title: '代码', setupOnly: '只在代码' })),
      id: capabilityId(root, localeFeatureId, 'zh-cn/setup-1'),
      localName: 'zh-cn/setup-1',
      origin: 'setup' as const,
    });
    // Topology transactions insert setup slots after the rediscovered file slots.
    for (const order of [[fileSlot, setupSlot], [setupSlot, fileSlot]]) {
      const t = getLocaleIndex(makeSnapshot([makePluginNode(root)], order))!.translator(root, 'zh-CN');
      expect(t('title')).toBe('文件');
      expect(t('fileOnly')).toBe('只在文件');
      expect(t('setupOnly')).toBe('只在代码');
    }
  });

  it('drops locale objects nested deeper than the catalog limit instead of failing the load', async () => {
    let nested: Record<string, unknown> = { leaf: 'too deep' };
    for (let level = 0; level < 20; level += 1) nested = { level: nested };
    const json = JSON.stringify({ ok: '好', deep: nested });
    const [convention] = localeFeature.authoring!.conventions!;
    const catalog = await convention!.load(
      { localName: 'zh-CN', source: '/tmp/locales/zh-CN.json', target: { kind: 'file' } } as never,
      { host: { readText: async () => json } } as never,
    );
    expect(catalog.locale).toBe('zh-CN');
    expect(catalog.messages.ok).toBe('好');
  });

  it('resolves translations with strict proximity: current plugin -> parent plugin -> root plugin', () => {
    const snapshot = makeSnapshot(nodes, slots);
    const index = getLocaleIndex(snapshot)!;
    expect(index).toBeInstanceOf(LocaleIndex);
    expect(index.ownerChain(child)).toEqual([child, parent, root]);

    const tChildZh = index.translator(child, 'zh-CN');
    expect(tChildZh('title')).toBe('子插件标题'); // own wins
    expect(tChildZh('childOnly')).toBe('子插件专属'); // own
    expect(tChildZh('parentOnly', { name: 'Zhin' })).toBe('来自父插件：Zhin'); // inherited from parent
    expect(tChildZh('common.cancel')).toBe('取消'); // recursively inherited from root
    expect(tChildZh('items', { count: 3 })).toBe('3 条'); // ICU plural inherited from root
    expect(tChildZh.has('common.ok')).toBe(true);
    expect(tChildZh.has('nonexistent.key')).toBe(false);

    const tChildEn = index.translator(child, 'en-GB');
    expect(tChildEn('title')).toBe('Child Title');
    expect(tChildEn('parentOnly', { name: 'Zhin' })).toBe('From parent: Zhin');
    expect(tChildEn('common.ok')).toBe('OK');
    expect(tChildEn('items', { count: 1 })).toBe('1 item');
    expect(tChildEn('items', { count: 5 })).toBe('5 items');

    // Japanese falls back cleanly along BCP-47 chain inside child, then parent, then root
    const tChildJa = index.translator(child, 'ja-JP');
    expect(tChildJa('title')).toBe('子プラグイン');
    expect(tChildJa('common.ok')).toBe('确定'); // project default zh-CN from root
  });

  it('injects context.t and context.useTranslator automatically on CapabilityContext', () => {
    const snapshot = makeSnapshot(nodes, slots);
    const ctx = createCapabilityContext({ snapshot, ownerId: child, locale: 'en' });

    expect(ctx.t('title')).toBe('Child Title');
    expect(ctx.t('parentOnly', { name: 'Bot' })).toBe('From parent: Bot');
    expect(ctx.t('common.cancel')).toBe('Cancel');

    const commonT = ctx.useTranslator('common');
    expect(commonT('ok')).toBe('OK');
    expect(commonT('cancel')).toBe('Cancel');

    const zhT = ctx.useTranslator(undefined, 'zh-CN');
    expect(zhT('title')).toBe('子插件标题');
  });

  it('merges messagesFor from root to current and lists registered locales', () => {
    const snapshot = makeSnapshot(nodes, slots);
    const index = getLocaleIndex(snapshot)!;

    const merged = index.messagesFor(child, 'en');
    expect(merged).toMatchObject({
      title: 'Child Title',
      childOnly: 'Child Only',
      parentOnly: 'From parent: {name}',
      common: { ok: 'OK', cancel: 'Cancel' },
    });

    expect(index.listLocales(root)).toEqual(['en', 'zh-CN']);
    expect(index.listLocales(child)).toEqual(['en', 'ja', 'zh-CN']);
  });

  it('validates programmatic addLocale arguments via localeFeature authoring contract', () => {
    const normalized = localeFeature.authoring.normalizeSetupArgs!({ hello: '哈囉' });
    const def = localeFeature.authoring.validate(normalized, {
      owner: root,
      feature: localeFeatureId,
      localName: 'zh-tw',
      source: 'setup:addLocale',
      target: 'server',
    });
    expect(def.locale).toBe('zh-TW');
    expect(def.messages).toEqual({ hello: '哈囉' });
    expect(() => localeFeature.authoring.normalizeSetupArgs!('not-an-object')).toThrow(TypeError);
    expect(() => defineLocale('invalid!tag', { a: '1' })).toThrow(TypeError);
  });
});
