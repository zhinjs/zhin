import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TypeScriptClientBuilder,
  extractPageMetadata,
} from '@zhin.js/pagemanager/client-build';

const temporary: string[] = [];
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pageSource = join(packageRoot, 'pages/index/index.tsx');

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('telegram console page', () => {
  it('exposes static definePage metadata with non-colliding keywords', async () => {
    const source = await readFile(pageSource, 'utf8');
    const metadata = extractPageMetadata(source, pageSource);
    expect(metadata).toMatchObject({
      title: 'Telegram 机器人',
      titleI18n: { en: 'Telegram Bot' },
      icon: 'Send',
      requiredPermissions: ['telegram:read'],
    });
    expect(metadata.section).toBeUndefined();
    expect(metadata.keywords?.['zh-CN']).not.toContain(metadata.title);
    expect(metadata.keywords?.en).not.toContain(metadata.titleI18n?.en);
  });

  it('compiles standalone TSX workbench without wrapping AdapterConsolePage', async () => {
    const project = await mkdtemp(join(tmpdir(), 'zhin-telegram-page-build-'));
    temporary.push(project);
    const builder = new TypeScriptClientBuilder({
      projectRoot: packageRoot,
      outDir: join(project, 'dist/client'),
      publicBase: '/assets/client',
    });
    const artifact = await builder.load<{
      module: string;
      metadata: { title?: string };
    }>(pageSource, {
      feature: 'zhin.page',
      owner: 'root/telegram',
      localName: 'index',
    });
    expect(artifact.module).toMatch(/^\/assets\/client\//u);
    expect(artifact.metadata.title).toBe('Telegram 机器人');
    const source = await readFile(pageSource, 'utf8');
    const contents = await readFile(
      join(project, 'dist/client', artifact.module.split('/').pop() ?? ''),
      'utf8',
    );
    expect(source).not.toContain('createAdapterConsolePage');
    expect(source).not.toContain('AdapterConsolePage');
    expect(contents).not.toContain('createAdapterConsolePage');
    expect(contents).toContain('TelegramWorkbenchPage');
    expect(contents).toContain('/scope/');
  });
});
