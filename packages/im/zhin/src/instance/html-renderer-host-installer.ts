import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { htmlRendererToken, type HtmlRendererHost } from '@zhin.js/plugin-runtime';
import type { RootResourceInstaller } from '@zhin.js/runtime';

const logger = getLogger('HtmlRenderer');

/** string 类型标注：避免 TS 将字面量 const 当静态依赖解析（optional peer）。 */
const HTML_RENDERER_PACKAGE: string = '@zhin.js/html-renderer';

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
 * Optional HtmlRenderer Host：启动时仅探测 `@zhin.js/html-renderer` 入口是否可用，
 * 延迟到首次 `render()` 时才动态加载模块与底层 `@pixel.js/shotium`，降低冷启动与空载 RSS；
 * 未安装时返回 undefined（core 出站规范化降级为纯文本，不报错）。
 */
export async function prepareHtmlRendererHost(config?: unknown): Promise<HtmlRendererHost | undefined> {
  const entryUrl = resolveHtmlRendererEntryUrl();
  if (!entryUrl) {
    logger.debug(formatCompact({
      op: 'html_renderer_skip',
      reason: 'package_unavailable',
    }));
    return undefined;
  }
  const normalizedConfig = config && typeof config === 'object' ? config as Record<string, unknown> : {};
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

/** 优先从应用根（ZHIN_PROJECT_ROOT / cwd）解析 optional peer 入口 URL，不触发模块加载。 */
function resolveHtmlRendererEntryUrl(): string | undefined {
  const roots = new Set<string>();
  const envRoot = process.env.ZHIN_PROJECT_ROOT?.trim();
  if (envRoot) roots.add(envRoot);
  roots.add(process.cwd());
  for (const root of roots) {
    try {
      // createRequire 走 CJS 条件，而该包 exports 只声明 import/development，
      // 故解析其 package.json 再按 exports['.'].import 拼入口文件。
      const manifestPath = createRequire(join(root, 'package.json'))
        .resolve(`${HTML_RENDERER_PACKAGE}/package.json`);
      const manifest = JSON.parse(
        readFileSync(manifestPath, 'utf8'),
      ) as { exports?: Record<string, Record<string, string>> };
      const manifestDir = dirname(manifestPath);
      const dotExports = manifest.exports?.['.'];
      const preferSource = import.meta.url.endsWith('.ts')
        && !manifestDir.split(/[/\\]/u).includes('node_modules');
      const candidates = preferSource
        ? [dotExports?.development, dotExports?.import ?? './lib/index.js']
        : [dotExports?.import ?? './lib/index.js', dotExports?.development];
      for (const entry of candidates) {
        if (!entry) continue;
        const absEntry = join(manifestDir, entry);
        if (!existsSync(absEntry)) continue;
        return pathToFileURL(absEntry).href;
      }
    } catch {
      // try next root
    }
  }
  try {
    return import.meta.resolve(HTML_RENDERER_PACKAGE);
  } catch {
    return undefined;
  }
}
