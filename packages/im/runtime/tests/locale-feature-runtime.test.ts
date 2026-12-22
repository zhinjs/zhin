import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  createCapabilityContext,
  definePlugin,
  getLocaleIndex,
  rootPluginId,
  type PluginDefinition,
  type PluginId,
} from '@zhin.js/kernel';
import {
  applyConfigPatches,
  RootRuntime,
  type ConfigDocumentPort,
  type ConfigDocumentSnapshot,
  type ConfigPatch,
  type ModuleRuntime,
  type RuntimeConfigDocument,
} from '../src/index.js';

const temporary: string[] = [];
const running: RootRuntime[] = [];
const environment = { name: 'test', mode: 'test' as const, platform: 'node' };
const manifest = { protocol: 1, type: 'plugin', entry: './plugin.ts' };

afterEach(async () => {
  await Promise.all(running.splice(0).map((r) => r.stop()));
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function put(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
}

class MemoryDocument implements ConfigDocumentPort {
  readonly sources: readonly string[];
  document: RuntimeConfigDocument;
  revision = 0;

  constructor(source: string, document: RuntimeConfigDocument) {
    this.sources = [source];
    this.document = structuredClone(document);
  }

  async read(): Promise<ConfigDocumentSnapshot> {
    return { document: structuredClone(this.document), revision: String(this.revision) };
  }

  async prepare(current: ConfigDocumentSnapshot, patches: readonly ConfigPatch[]) {
    const document = applyConfigPatches(current.document, patches);
    return {
      document,
      commit: async () => {
        this.document = structuredClone(document);
        this.revision += 1;
        return this.read();
      },
      rollback: async () => {},
    };
  }
}

describe('built-in localeFeature in RootRuntime (ADR 0071 Phase 2)', () => {
  it('auto-discovers locales/*.json without zhin.features, resolves current -> root, isolates siblings, supports addLocale, and hot-reloads JSON edits', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-locale-feature-')));
    temporary.push(root);

    // Root project (no locale feature declared in zhin.features!)
    await put(join(root, 'package.json'), JSON.stringify({
      name: '@test/app',
      dependencies: { '@test/child': 'workspace:*', '@test/sibling': 'workspace:*' },
      zhin: manifest,
    }));
    await put(join(root, 'plugin.ts'), 'export default {};\n');
    await put(join(root, 'locales/zh-CN.json'), JSON.stringify({
      common: { confirm: '确认', cancel: '取消' },
      greeting: '根项目你好 {name}',
    }));
    await put(join(root, 'locales/en.json'), JSON.stringify({
      common: { confirm: 'Confirm', cancel: 'Cancel' },
      greeting: 'Root hello {name}',
    }));

    // Child plugin (with both disk locales/*.json & programmatic addLocale('ja', ...))
    const childDir = join(root, 'plugins/child');
    await put(join(childDir, 'package.json'), JSON.stringify({
      name: '@test/child',
      zhin: manifest,
    }));
    await put(join(childDir, 'plugin.ts'), 'export default {};\n');
    await put(join(childDir, 'locales/zh-CN.json'), JSON.stringify({
      greeting: '子插件你好 {name}',
      childOnly: '子插件专属',
    }));
    const childEnPath = join(childDir, 'locales/en.json');
    await put(childEnPath, JSON.stringify({
      greeting: 'Child hello {name}',
      childOnly: 'Child only',
    }));

    // Sibling plugin (only has its own zh-CN banner, inherits everything else from root)
    const siblingDir = join(root, 'plugins/sibling');
    await put(join(siblingDir, 'package.json'), JSON.stringify({
      name: '@test/sibling',
      zhin: manifest,
    }));
    await put(join(siblingDir, 'plugin.ts'), 'export default {};\n');
    await put(join(siblingDir, 'locales/zh-CN.json'), JSON.stringify({
      siblingBanner: '兄弟插件公告',
    }));

    const definitions = new Map<string, PluginDefinition>([
      [join(root, 'plugin.ts'), definePlugin({ name: 'root' })],
      [join(childDir, 'plugin.ts'), definePlugin({
        name: 'child',
        setup(context) {
          context.addLocale?.('ja', { greeting: '子プラグインこんにちは {name}' });
          context.addLocale?.('zh-TW', { greeting: '子外掛你好 {name}' });
        },
      })],
      [join(siblingDir, 'plugin.ts'), definePlugin({ name: 'sibling' })],
    ]);

    const modules: ModuleRuntime = {
      async load<T>(source: string): Promise<T> {
        const def = definitions.get(source);
        if (!def) throw new Error(`Unexpected module load: ${source}`);
        return { default: def } as T;
      },
      async close() {},
    };

    const config = new MemoryDocument(join(root, 'zhin.config.json'), {
      configVersion: 2,
      locale: 'zh-CN',
      plugins: { child: '@test/child', sibling: '@test/sibling' },
    });

    const runtime = new RootRuntime({
      projectRoot: root,
      config,
      environment,
      modules,
    });
    running.push(runtime);
    await runtime.start();

    const index = getLocaleIndex(runtime.snapshot);
    expect(index).toBeDefined();

    const childNode = [...runtime.snapshot.tree.values()].find((n) => n.packageName === '@test/child');
    const siblingNode = [...runtime.snapshot.tree.values()].find((n) => n.packageName === '@test/sibling');
    expect(childNode).toBeDefined();
    expect(siblingNode).toBeDefined();
    const childId = childNode!.id as PluginId;
    const siblingId = siblingNode!.id as PluginId;

    // 1. Proximity lookup: child -> root
    const childCtxZh = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: childId, locale: 'zh-CN' });
    expect(childCtxZh.t('greeting', { name: 'Ada' })).toBe('子插件你好 Ada'); // own overrides root
    expect(childCtxZh.t('childOnly')).toBe('子插件专属'); // own
    expect(childCtxZh.t('common.cancel')).toBe('取消'); // inherited from root

    const childCtxEn = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: childId, locale: 'en' });
    expect(childCtxEn.t('greeting', { name: 'Ada' })).toBe('Child hello Ada');
    expect(childCtxEn.useTranslator('common')('confirm')).toBe('Confirm');

    // 2. Programmatic addLocale('ja', ...) & addLocale('zh-TW', ...) work seamlessly
    const childCtxJa = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: childId, locale: 'ja-JP' });
    expect(childCtxJa.t('greeting', { name: 'Ada' })).toBe('子プラグインこんにちは Ada');
    expect(childCtxJa.t('common.confirm')).toBe('确认'); // falls back to root projectLocale zh-CN

    const childCtxTw = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: childId, locale: 'zh-TW' });
    expect(childCtxTw.t('greeting', { name: 'Ada' })).toBe('子外掛你好 Ada');

    // 3. Sibling plugin resolves its own + root, never sees child's keys
    const siblingCtxZh = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: siblingId, locale: 'zh-CN' });
    expect(siblingCtxZh.t('siblingBanner')).toBe('兄弟插件公告');
    expect(siblingCtxZh.t('greeting', { name: 'Ada' })).toBe('根项目你好 Ada');
    expect(siblingCtxZh.t.has('childOnly')).toBe(false);

    // 4. Root plugin resolves only root
    const rootCtxEn = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: rootPluginId(), locale: 'en' });
    expect(rootCtxEn.t('greeting', { name: 'Ada' })).toBe('Root hello Ada');

    // 5. Hot reload: edit child's locales/en.json on disk and reload via HMR coordinator
    const coordinator = runtime.createHmrCoordinator({
      onRestartRequired() { throw new Error('unexpected restart'); },
      onError(error) { throw error; },
    });
    await put(childEnPath, JSON.stringify({
      greeting: 'Hot-reloaded child hello {name}',
      childOnly: 'Child only',
    }));
    await coordinator.enqueue(childEnPath);
    await coordinator.stop();

    const childCtxAfter = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: childId, locale: 'en' });
    expect(childCtxAfter.t('greeting', { name: 'Ada' })).toBe('Hot-reloaded child hello Ada');
    expect(childCtxAfter.t('common.cancel')).toBe('Cancel');
  });

  it('skips broken or non-string locale entries instead of failing the generation, and merges addLocale with locales/ and repeated calls', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-locale-lenient-')));
    temporary.push(root);
    await put(join(root, 'package.json'), JSON.stringify({ name: '@test/app', zhin: manifest }));
    await put(join(root, 'plugin.ts'), 'export default {};\n');
    await put(join(root, 'locales/zh-CN.json'), JSON.stringify({ title: '标题', count: 3, items: ['a', 'b'], nested: { ok: '好', bad: null } }));
    await put(join(root, 'locales/en.json'), '{ not json');
    await put(join(root, 'locales/zh_CN.json'), JSON.stringify({ title: '重复文件' }));

    const modules: ModuleRuntime = {
      async load<T>(): Promise<T> {
        return { default: definePlugin({
          name: 'root',
          setup(context) {
            context.addLocale?.('zh-CN', { extra: '额外', title: '被文件覆盖' });
            context.addLocale?.('zh_CN', { more: '更多' });
            context.addLocale?.('ja', { title: 'タイトル' });
            context.addLocale?.('ja', { extra: '追加' });
          },
        }) } as T;
      },
      async close() {},
    };
    const config = new MemoryDocument(join(root, 'zhin.config.json'), { configVersion: 2, locale: 'zh-CN' });
    const runtime = new RootRuntime({ projectRoot: root, config, environment, modules });
    running.push(runtime);
    await runtime.start();

    const zh = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: rootPluginId(), locale: 'zh-CN' });
    expect(zh.t('title')).toBe('标题'); // locales/ file keeps its key over addLocale; zh_CN.json is skipped
    expect(zh.t('nested.ok')).toBe('好');
    expect(zh.t.has('count')).toBe(false);
    expect(zh.t.has('items')).toBe(false);
    expect(zh.t('extra')).toBe('额外');
    expect(zh.t('more')).toBe('更多');

    const ja = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: rootPluginId(), locale: 'ja' });
    expect(ja.t('title')).toBe('タイトル');
    expect(ja.t('extra')).toBe('追加');

    // The broken en.json contributes nothing; English falls back along the chain.
    const en = createCapabilityContext({ snapshot: runtime.snapshot, ownerId: rootPluginId(), locale: 'en' });
    expect(en.t('title')).toBe('标题');
  });
});
