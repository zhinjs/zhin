import { wizardText } from './messages.js';
import fs from 'fs-extra';
import path from 'node:path';
import yaml from 'yaml';
import {
  APPLICATION_PLUGIN_RESERVED_KEYS,
  createConfigDocument,
  JsonConfigDocument,
  readApplicationPluginDeclaration,
  readSourcePluginOrder,
  YamlConfigDocument,
} from '@zhin.js/runtime/config';
import { unifiedLineDiff } from './unified-diff.js';
import { isDeepStrictEqual } from 'node:util';
import {
  readPluginConfigurationMap,
  ROOT_CONFIG_FILE_NAMES,
  rootConfigFormat,
  selectRootConfigFile,
  type ConfigPatch,
  type RootConfigFormat,
  type Locale,
} from '@zhin.js/kernel';

const CONSOLE_URL = 'https://console.zhin.dev';
const SANDBOX_PLUGIN = '@zhin.js/adapter-sandbox';

/**
 * 由插件包名推导默认 instanceKey（@zhin.js/adapter-telegram → telegram，zhin.js-lucky → lucky）。
 * 结果总是合法的实例别名：只含小写字母、数字和连字符，且不与主配置的保留键重名。
 */
export function packageToInstanceKey(packageName: string): string {
  const name = packageName.includes('/')
    ? packageName.split('/').pop() ?? packageName
    : packageName;
  const key = name
    .replace(/^zhin\.js-/, '')
    .replace(/^(adapter|plugin|service)-/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+/u, '');
  return APPLICATION_PLUGIN_RESERVED_KEYS.includes(key) ? `${key}-plugin` : key;
}

export type ProjectConfigFormat = RootConfigFormat;

export interface LoadedProjectConfig {
  status: 'loaded' | 'missing' | 'unsupported';
  cwd: string;
  configPath?: string;
  relativePath?: string;
  format?: ProjectConfigFormat;
  config: Record<string, unknown>;
  writable: boolean;
  /** Exact preview source: comments and declaration order are concurrency inputs. */
  source?: string;
  message?: string;
}

export interface ProjectConfigPlanOptions {
  cwd?: string;
  loaded?: LoadedProjectConfig;
  configPath?: string;
  config?: Record<string, unknown>;
  format?: ProjectConfigFormat;
  enablePlugins?: string[];
  ensureConsole?: boolean;
  ensureSandbox?: boolean;
  ensureHttp?: boolean;
}

export interface ProjectConfigPlan {
  cwd: string;
  status: LoadedProjectConfig['status'];
  configPath?: string;
  relativePath?: string;
  format?: ProjectConfigFormat;
  writable: boolean;
  expectedSource?: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  mutations: string[];
  changed: boolean;
  message?: string;
}

export interface ConsoleConfigDiagnosis {
  missingSandboxPlugin: boolean;
  missingConsoleOrigin: boolean;
  missingHttpToken: boolean;
}

function configFormatFromPath(filePath: string): ProjectConfigFormat | null {
  return rootConfigFormat(filePath) ?? null;
}

function cloneConfig(config: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
}

function parseConfig(content: string, format: ProjectConfigFormat): Record<string, unknown> {
  if (format === 'json') {
    const parsed = JSON.parse(content) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  }
  const parsed = yaml.parse(content) as unknown;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {};
}

function serializeConfig(config: Record<string, unknown>, format: ProjectConfigFormat): string {
  if (format === 'json') return `${JSON.stringify(config, null, 2)}\n`;
  return yaml.stringify(config);
}

function findProjectConfigPath(cwd: string): string | null {
  const existing = ROOT_CONFIG_FILE_NAMES
    .map((candidate) => path.join(cwd, candidate))
    .filter((configPath) => fs.existsSync(configPath));
  return selectRootConfigFile(existing) ?? null;
}

export function loadProjectConfig(cwd = process.cwd(), configPath?: string, locale: Locale = 'zh-CN'): LoadedProjectConfig {
  const resolvedPath = configPath ? path.resolve(cwd, configPath) : findProjectConfigPath(cwd);
  if (!resolvedPath) {
    return {
      status: 'missing',
      cwd,
      config: {},
      writable: false,
      message: wizardText(locale, "未找到 Root YAML/JSON 配置文件"),
    };
  }

  const format = configFormatFromPath(resolvedPath);
  const relativePath = path.relative(cwd, resolvedPath) || path.basename(resolvedPath);
  if (!format) {
    return {
      status: 'unsupported',
      cwd,
      configPath: resolvedPath,
      relativePath,
      config: {},
      writable: false,
      message: wizardText(locale, "{v0} 暂不支持自动写入", [path.basename(resolvedPath)]),
    };
  }

  const content = fs.readFileSync(resolvedPath, 'utf8');
  readSourcePluginOrder(content, format === 'json' ? 'JSON' : 'YAML');
  const config = parseConfig(content, format);
  try {
    readApplicationPluginDeclaration(config, relativePath);
  } catch (error) {
    return {
      status: 'unsupported',
      cwd,
      configPath: resolvedPath,
      relativePath,
      format,
      config,
      writable: false,
      message: wizardText(locale, "{v0}；请先运行 zhin migrate", [error instanceof Error ? error.message : String(error)]),
    };
  }
  return {
    status: 'loaded',
    cwd,
    configPath: resolvedPath,
    relativePath,
    format,
    config,
    source: content,
    writable: true,
  };
}

function ensurePlugins(config: Record<string, unknown>, pluginsToAdd: readonly string[], mutations: string[]): void {
  const declaration = readApplicationPluginDeclaration(config);
  const plugins = { ...(config.plugins as Record<string, string> | undefined) };
  for (const pkg of pluginsToAdd) {
    const instanceKey = packageToInstanceKey(pkg);
    const existing = declaration.instances.find(item => item.instanceKey === instanceKey);
    if (existing && existing.package !== pkg) throw new Error(`Plugin instance ${instanceKey} already belongs to ${existing.package}`);
    if (!existing) {
      plugins[instanceKey] = pkg;
      mutations.push(`added ${instanceKey} (${pkg}) to plugins`);
    }
  }
  config.plugins = plugins;
  readApplicationPluginDeclaration(config);
}

function ensureHttp(config: Record<string, unknown>, mutations: string[]): void {
  const http = config.http && typeof config.http === 'object' && !Array.isArray(config.http)
    ? { ...(config.http as Record<string, unknown>) }
    : {};
  const corsOrigins = Array.isArray(http.corsOrigins)
    ? http.corsOrigins.filter((origin): origin is string => typeof origin === 'string')
    : [];

  let changed = false;
  if (!hasConsoleOrigin(corsOrigins)) {
    corsOrigins.push(CONSOLE_URL);
    http.corsOrigins = corsOrigins;
    mutations.push(`added ${CONSOLE_URL} to http.corsOrigins`);
    changed = true;
  }
  if (typeof http.token !== 'string' || http.token.trim().length === 0) {
    http.token = '${HTTP_TOKEN}';
    mutations.push('added http.token');
    changed = true;
  }
  if (changed || !config.http) {
    config.http = http;
  }
}

export function createProjectConfigPlan(options: ProjectConfigPlanOptions, locale: Locale = 'zh-CN'): ProjectConfigPlan {
  const cwd = options.cwd ?? options.loaded?.cwd ?? process.cwd();
  const configuredFormat = options.format
    ?? (options.configPath ? configFormatFromPath(options.configPath) ?? undefined : undefined);
  const loaded = options.loaded ?? (
    options.config
      ? {
        status: 'loaded' as const,
        cwd,
        configPath: options.configPath,
        relativePath: options.configPath ? path.relative(cwd, options.configPath) : undefined,
        format: configuredFormat,
        config: options.config,
        writable: Boolean(options.configPath && configuredFormat),
      }
      : loadProjectConfig(cwd, options.configPath, locale)
  );

  const sourceConfig = options.config ?? loaded.config;
  const before = cloneConfig(sourceConfig);
  const after = cloneConfig(sourceConfig);
  const mutations: string[] = [];

  if (loaded.status === 'loaded' || options.config) {
    if (options.ensureSandbox) {
      ensurePlugins(after, [SANDBOX_PLUGIN], mutations);
    }
    if (options.enablePlugins?.length) {
      ensurePlugins(after, options.enablePlugins, mutations);
    }
    if (options.ensureConsole || options.ensureHttp) {
      // 新形态下 Console Host 由 CLI composition root 装配；Console 可达只需 http.token + corsOrigins
      ensureHttp(after, mutations);
    }
  }

  return {
    cwd,
    status: loaded.status,
    configPath: loaded.configPath,
    relativePath: loaded.relativePath,
    format: loaded.format,
    writable: loaded.writable,
    expectedSource: 'source' in loaded ? loaded.source : (loaded.configPath && fs.existsSync(loaded.configPath) ? fs.readFileSync(loaded.configPath, 'utf8') : undefined),
    before,
    after,
    mutations,
    changed: mutations.length > 0,
    message: loaded.message,
  };
}

/** Lines of unchanged context around each change in {@link renderProjectConfigPatch}. */
const PROJECT_CONFIG_PATCH_CONTEXT = 3;

/**
 * Preview of the config change as a unified diff (#1250): only the changed lines with
 * {@link PROJECT_CONFIG_PATCH_CONTEXT} lines around them, computed from the text that
 * {@link applyProjectConfigPlan} would write (comments and key order kept), not from a
 * re-serialised document.
 */
export function renderProjectConfigPatch(plan: ProjectConfigPlan, locale: Locale = 'zh-CN'): string {
  if (!plan.changed) return wizardText(locale, "配置无需改动。");
  const format = plan.format ?? 'yaml';
  const name = (plan.relativePath ?? 'zhin.config.yml').split(path.sep).join('/');
  const after = previewProjectConfigSource(plan);
  const diff = after === undefined
    ? unifiedLineDiff(serializeConfig(plan.before, format), serializeConfig(plan.after, format), {
      from: `a/${name}`, to: `b/${name}`, context: PROJECT_CONFIG_PATCH_CONTEXT,
    })
    : unifiedLineDiff(plan.expectedSource!, after, {
      from: `a/${name}`, to: `b/${name}`, context: PROJECT_CONFIG_PATCH_CONTEXT,
    });
  return diff || wizardText(locale, "配置无需改动。");
}

/** Per-key patches {@link applyProjectConfigPlan} hands to the config document. */
function projectConfigPatches(plan: ProjectConfigPlan): ConfigPatch[] {
  const keys = new Set([...Object.keys(plan.before), ...Object.keys(plan.after)]);
  return [...keys].filter(key => !isDeepStrictEqual(plan.before[key], plan.after[key])).flatMap((key): ConfigPatch[] => {
    if (key === 'plugins') {
      const before = plan.before.plugins as Record<string, string> | undefined;
      const after = plan.after.plugins as Record<string, string> | undefined;
      return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
        .filter(alias => before?.[alias] !== after?.[alias])
        .map(alias => Object.hasOwn(after ?? {}, alias)
          ? { op: 'set' as const, path: ['plugins', alias], value: after![alias] }
          : { op: 'remove' as const, path: ['plugins', alias] });
    }
    return [Object.hasOwn(plan.after, key)
      ? { op: 'set' as const, path: [key], value: plan.after[key] }
      : { op: 'remove' as const, path: [key] }];
  });
}

/** Exposes the documents' own (comment-preserving) patcher without touching the file. */
class YamlPreviewDocument extends YamlConfigDocument {
  preview(source: string, patches: readonly ConfigPatch[]): string { return this.patchSource(source, patches).source; }
}
class JsonPreviewDocument extends JsonConfigDocument {
  preview(source: string, patches: readonly ConfigPatch[]): string { return this.patchSource(source, patches).source; }
}

/**
 * The text {@link applyProjectConfigPlan} would write, from the source read at planning time.
 * `undefined` when the plan has no source text (an in-memory config) or the patcher refuses it.
 */
function previewProjectConfigSource(plan: ProjectConfigPlan): string | undefined {
  if (plan.expectedSource === undefined || !plan.configPath || !plan.format) return undefined;
  const document = plan.format === 'json'
    ? new JsonPreviewDocument(plan.configPath)
    : new YamlPreviewDocument(plan.configPath);
  try {
    return document.preview(plan.expectedSource, projectConfigPatches(plan));
  } catch {
    return undefined;
  }
}

export async function applyProjectConfigPlan(plan: ProjectConfigPlan, locale: Locale = 'zh-CN'): Promise<boolean> {
  if (!plan.changed) return false;
  if (!plan.writable || !plan.configPath || !plan.format) return false;
  const document = createConfigDocument(plan.configPath);
  const snapshot = await document.readSource();
  if ((plan.expectedSource !== undefined && snapshot.source !== plan.expectedSource) || !isDeepStrictEqual(snapshot.document, plan.before)) throw new Error(wizardText(locale, "配置已在预览后发生变更，请重新生成配置计划。"));
  const patches = projectConfigPatches(plan);
  await (await document.prepare(snapshot, patches)).commit();
  return true;
}

export function diagnoseConsoleConfig(config: Record<string, unknown>): ConsoleConfigDiagnosis {
  const http = config.http && typeof config.http === 'object' && !Array.isArray(config.http)
    ? config.http as Record<string, unknown>
    : {};
  const corsOrigins = Array.isArray(http.corsOrigins) ? http.corsOrigins : [];

  const plugins = readPluginConfigurationMap(config);
  return {
    missingSandboxPlugin: !('sandbox' in plugins),
    missingConsoleOrigin: !hasConsoleOrigin(corsOrigins.filter((origin): origin is string => typeof origin === 'string')),
    missingHttpToken: typeof http.token !== 'string' || http.token.trim().length === 0,
  };
}

function hasConsoleOrigin(origins: readonly string[]): boolean {
  return origins.some((origin) => {
    try {
      return new URL(origin).origin === CONSOLE_URL;
    } catch {
      return false;
    }
  });
}

export function applyConsoleConfigFixes(config: Record<string, unknown>, locale: Locale = 'zh-CN'): boolean {
  const plan = createProjectConfigPlan({
    cwd: process.cwd(),
    config,
    ensureConsole: true,
    ensureSandbox: true,
    ensureHttp: true,
  }, locale);
  Object.keys(config).forEach((key) => delete config[key]);
  Object.assign(config, plan.after);
  return plan.changed;
}
