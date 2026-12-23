import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { htmlRendererToken, type HtmlRendererHost } from '@zhin.js/kernel';
import type { RootResourceInstaller } from '@zhin.js/runtime';

const logger = getLogger('HtmlRenderer');

/** string 类型标注：避免 TS 将字面量 const 当静态依赖解析（optional peer）。 */
const HTML_RENDERER_PACKAGE: string = '@zhin.js/components';
const HTML_RENDERER_SUBPATH = './html';
/** The native engine: an optional peer of the package above, so it must be probed on its own. */
const HTML_RENDERER_ENGINE = '@pixel.js/shotium';
/** The package that shipped the renderer (and pulled the engine in) before it moved. */
const RETIRED_HTML_RENDERER_PACKAGE = '@zhin.js/html-renderer';

interface HtmlRendererModule {
  createHtmlRenderer(
    config?: Record<string, unknown>,
    logger?: {
      debug?(...args: unknown[]): void;
      warn?(...args: unknown[]): void;
      info?(...args: unknown[]): void;
    },
  ): HtmlRendererHost;
}

/**
 * Optional HtmlRenderer Host：启动时仅探测 `@zhin.js/components/html` 入口与引擎 `@pixel.js/shotium` 是否都可用，
 * 延迟到首次 `render()` 时才动态加载两者，降低冷启动与空载 RSS；
 * 未安装时返回 undefined（core 出站规范化降级为纯文本，不报错）。
 */
export async function prepareHtmlRendererHost(config?: unknown): Promise<HtmlRendererHost | undefined> {
  const entryUrl = resolveHtmlRendererEntryUrl();
  if (!entryUrl) {
    logger.debug(formatCompact({
      op: 'html_renderer_skip',
      reason: 'package_unavailable',
    }));
    if (retiredHtmlRendererInstalled()) {
      logger.warn(`${RETIRED_HTML_RENDERER_PACKAGE} 已并入 @zhin.js/components，不再被加载，HTML 消息会降级为文字：`
        + `安装最新的 @zhin.js/components 与 ${HTML_RENDERER_ENGINE}，然后删除 ${RETIRED_HTML_RENDERER_PACKAGE} 依赖`);
    } else if ([...applicationRoots()].some(engineWithoutRenderer)) {
      logger.warn(`已安装渲染引擎 ${HTML_RENDERER_ENGINE}，但没有带 /html 的 ${HTML_RENDERER_PACKAGE}（未安装或版本太旧），`
        + `HTML 消息会降级为文字：运行 pnpm add ${HTML_RENDERER_PACKAGE}@latest`);
    }
    return undefined;
  }
  const rawConfig = config && typeof config === 'object' ? config as Record<string, unknown> : {};
  const nestedConfig = rawConfig.htmlRenderer && typeof rawConfig.htmlRenderer === 'object'
    ? rawConfig.htmlRenderer as Record<string, unknown>
    : undefined;
  const hasExplicitScale = typeof rawConfig.scale === 'number' || typeof nestedConfig?.scale === 'number';
  const normalizedConfig: Record<string, unknown> = hasExplicitScale
    ? rawConfig
    : nestedConfig
    ? { ...rawConfig, htmlRenderer: { scale: 2, ...nestedConfig } }
    : { scale: 2, ...rawConfig };
  let loadedHost: Promise<HtmlRendererHost> | undefined;
  const loadHost = (): Promise<HtmlRendererHost> => {
    if (!loadedHost) {
      loadedHost = (async () => {
        const mod = await import(entryUrl) as HtmlRendererModule;
        const host = mod.createHtmlRenderer(normalizedConfig, {
          debug: (...args) => logger.debug(args.map(String).join(' ')),
          warn: (...args) => logger.warn(args.map(String).join(' ')),
        });
        logger.debug(formatCompact({ op: 'html_renderer_ready' }));
        return host;
      })();
      loadedHost.catch((error) => {
        logger.warn(formatCompact({
          op: 'html_renderer_load_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
        loadedHost = undefined;
      });
    }
    return loadedHost;
  };
  return {
    async render(html, options) {
      const host = await loadHost();
      return host.render(html, options);
    },
  };
}

export function installHtmlRendererHost(host: HtmlRendererHost | undefined): RootResourceInstaller {
  return ({ resources }) => {
    if (!host) return;
    resources.provide(htmlRendererToken, host);
  };
}

function applicationRoots(): Set<string> {
  const roots = new Set<string>();
  const envRoot = process.env.ZHIN_PROJECT_ROOT?.trim();
  if (envRoot) roots.add(envRoot);
  roots.add(process.cwd());
  return roots;
}

/**
 * Whether `import` from this file finds the package. Not `require.resolve`: that also searches NODE_PATH,
 * which pnpm's bin shims point at its hoisted store, where `import` never looks.
 */
function packageInstalledFor(file: string, packageName: string): boolean {
  let directory = dirname(file);
  for (;;) {
    if (existsSync(join(directory, 'node_modules', packageName, 'package.json'))) return true;
    const parent = dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
}

function retiredHtmlRendererInstalled(): boolean {
  return [...applicationRoots()].some(root =>
    packageInstalledFor(join(root, 'package.json'), RETIRED_HTML_RENDERER_PACKAGE));
}

/** The project installed the engine itself, so it wants images, yet no usable renderer was found. */
function engineWithoutRenderer(root: string): boolean {
  return existsSync(join(root, 'node_modules', HTML_RENDERER_ENGINE, 'package.json'));
}

/** 优先从应用根（ZHIN_PROJECT_ROOT / cwd）解析 optional peer 入口 URL，不触发模块加载。 */
function resolveHtmlRendererEntryUrl(): string | undefined {
  for (const root of applicationRoots()) {
    const entryUrl = resolveHtmlRendererFrom(root);
    if (entryUrl) return entryUrl;
  }
  try {
    const entryUrl = import.meta.resolve(`${HTML_RENDERER_PACKAGE}/html`);
    return packageInstalledFor(fileURLToPath(entryUrl), HTML_RENDERER_ENGINE) ? entryUrl : undefined;
  } catch {
    return undefined;
  }
}

/** 从一个应用根解析渲染器入口；包或引擎缺一个都返回 undefined。 */
export function resolveHtmlRendererFrom(root: string): string | undefined {
  try {
    // createRequire 走 CJS 条件，而该包 exports 只声明 import/development，
    // 故解析其 package.json 再按 exports['./html'].import 拼入口文件。
    const manifestPath = createRequire(join(root, 'package.json'))
      .resolve(`${HTML_RENDERER_PACKAGE}/package.json`);
    // 引擎是 @zhin.js/components 的可选 peer：没装它就当作渲染器不可用。
    if (!packageInstalledFor(manifestPath, HTML_RENDERER_ENGINE)) return undefined;
    const manifest = JSON.parse(
      readFileSync(manifestPath, 'utf8'),
    ) as { exports?: Record<string, Record<string, string>> };
    const manifestDir = dirname(manifestPath);
    const entryExports = manifest.exports?.[HTML_RENDERER_SUBPATH];
    const preferSource = import.meta.url.endsWith('.ts')
      && !manifestDir.split(/[/\\]/u).includes('node_modules');
    const candidates = preferSource
      ? [entryExports?.development, entryExports?.import]
      : [entryExports?.import, entryExports?.development];
    for (const entry of candidates) {
      if (!entry) continue;
      const absEntry = join(manifestDir, entry);
      if (existsSync(absEntry)) return pathToFileURL(absEntry).href;
    }
  } catch {
    // 该应用根下没有这个包
  }
  return undefined;
}
