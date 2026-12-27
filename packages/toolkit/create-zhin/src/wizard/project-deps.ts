import type { Locale } from '@zhin.js/kernel';
import { wizardText } from './messages.js';
import { createRequire } from 'node:module';
import fs from 'fs-extra';
import path from 'node:path';
import yaml from 'yaml';
import type { AISetupConfig } from './ai.js';
import type { InitOptions } from './types.js';

/**
 * Diagnostic baseline for the AI stack (any declared version is accepted).
 * Scaffolds write derived ranges instead of `latest`: `withScaffoldVersionRanges()` uses the
 * `@zhin.js/agent` release version and the third-party ranges Zhin declares as peers.
 */
export const AI_STACK_VERSIONS = {
  '@zhin.js/agent': 'latest',
  zod: 'latest',
  ai: 'latest',
  '@modelcontextprotocol/sdk': 'latest',
  '@ai-sdk/openai': 'latest',
  '@ai-sdk/anthropic': 'latest',
  '@ai-sdk/google': 'latest',
  '@ai-sdk/deepseek': 'latest',
  '@ai-sdk/minimax': 'latest',
  '@ai-sdk/openai-compatible': 'latest',
} as const;

/** @deprecated 使用 AI_STACK_VERSIONS['@modelcontextprotocol/sdk'] */
export const MCP_SDK_VERSION = AI_STACK_VERSIONS['@modelcontextprotocol/sdk'];

const WIZARD_ALIAS_TO_SDK: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  deepseek: 'deepseek',
  google: 'google',
  gemini: 'google',
  ollama: 'ollama',
  minimax: 'minimax',
  moonshot: 'openai-compatible',
  zhipu: 'openai-compatible',
  qwen: 'openai-compatible',
  siliconflow: 'openai-compatible',
  openrouter: 'openai-compatible',
  volcengine: 'openai-compatible',
};

const SDK_TO_NPM_PACKAGE: Record<string, keyof typeof AI_STACK_VERSIONS> = {
  openai: '@ai-sdk/openai',
  anthropic: '@ai-sdk/anthropic',
  google: '@ai-sdk/google',
  deepseek: '@ai-sdk/deepseek',
  minimax: '@ai-sdk/minimax',
  'codex-subscription': '@ai-sdk/openai',
  'claude-subscription': '@ai-sdk/anthropic',
  antigravity: '@ai-sdk/google',
  ollama: '@ai-sdk/openai-compatible',
  'openai-compatible': '@ai-sdk/openai-compatible',
};

const PROVIDER_SDK_PACKAGES: Record<string, { pkg: string; version: string }> = {
  openai: { pkg: '@ai-sdk/openai', version: AI_STACK_VERSIONS['@ai-sdk/openai'] },
  anthropic: { pkg: '@ai-sdk/anthropic', version: AI_STACK_VERSIONS['@ai-sdk/anthropic'] },
  google: { pkg: '@ai-sdk/google', version: AI_STACK_VERSIONS['@ai-sdk/google'] },
  gemini: { pkg: '@ai-sdk/google', version: AI_STACK_VERSIONS['@ai-sdk/google'] },
  deepseek: { pkg: '@ai-sdk/deepseek', version: AI_STACK_VERSIONS['@ai-sdk/deepseek'] },
  minimax: { pkg: '@ai-sdk/minimax', version: AI_STACK_VERSIONS['@ai-sdk/minimax'] },
  ollama: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  moonshot: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  zhipu: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  qwen: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  siliconflow: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  openrouter: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  volcengine: { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
  'openai-compatible': { pkg: '@ai-sdk/openai-compatible', version: AI_STACK_VERSIONS['@ai-sdk/openai-compatible'] },
};

/** @ai-sdk/* 主版本 ≥ threshold 时需 ai@7 */
const AI7_REQUIRED_SDK_MAJOR: Record<string, number> = {
  '@ai-sdk/openai-compatible': 3,
  '@ai-sdk/openai': 4,
  '@ai-sdk/anthropic': 4,
  '@ai-sdk/google': 4,
  '@ai-sdk/deepseek': 3,
};

function providerSdkPackage(provider?: string): { pkg: string; version: string } | undefined {
  if (!provider) return undefined;
  return PROVIDER_SDK_PACKAGES[provider];
}

function inferSdkId(providerAlias: string, entry?: { sdk?: string }): string | undefined {
  const explicit = entry?.sdk?.trim();
  if (explicit) return explicit;
  if (WIZARD_ALIAS_TO_SDK[providerAlias]) return WIZARD_ALIAS_TO_SDK[providerAlias];
  if (SDK_TO_NPM_PACKAGE[providerAlias]) return providerAlias;
  return undefined;
}

function packagesForSdkIds(sdkIds: Iterable<string>): Record<string, string> {
  const deps: Record<string, string> = {};
  for (const sdkId of sdkIds) {
    const npmName = SDK_TO_NPM_PACKAGE[sdkId];
    if (!npmName) continue;
    deps[npmName] = AI_STACK_VERSIONS[npmName];
  }
  return deps;
}

function collectSdkPackagesFromSetup(ai: AISetupConfig): Record<string, string> {
  const sdkIds = new Set<string>();
  const agentProvider = ai.agentProvider;
  if (agentProvider) {
    const id = inferSdkId(agentProvider, ai.providers?.[agentProvider] as { sdk?: string });
    if (id) sdkIds.add(id);
  }
  for (const [alias, entry] of Object.entries(ai.providers ?? {})) {
    const id = inferSdkId(alias, entry as { sdk?: string });
    if (id) sdkIds.add(id);
  }
  return packagesForSdkIds(sdkIds);
}

function collectSdkPackagesFromPlan(proposal: unknown): Record<string, string> {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) return {};
  const rec = proposal as Record<string, unknown>;
  const sdkIds = new Set<string>();
  const services = (rec as { services?: Record<string, { driver?: string | { id?: string }; models?: Record<string, { protocol?: string }> }> } | undefined)?.services;
  for (const service of Object.values(services ?? {})) {
    const driver = typeof service.driver === 'string' ? service.driver : service.driver?.id;
    if (driver && SDK_TO_NPM_PACKAGE[driver]) sdkIds.add(driver);
    // OpenCode selects its wire contract explicitly per model. A native model ID
    // cannot identify which optional SDK is needed.
    if (driver === 'opencode-go' || driver === 'opencode-zen') {
      const protocols: Record<string, string> = { 'openai-chat': 'openai-compatible', 'openai-responses': 'openai', 'anthropic-messages': 'anthropic', 'google-generate-content': 'google' };
      for (const model of Object.values(service.models ?? {})) {
        const sdk = model.protocol ? protocols[model.protocol] : undefined;
        if (sdk) sdkIds.add(sdk);
      }
    }
  }

  return packagesForSdkIds(sdkIds);
}

function parseMajor(versionSpec: string | undefined): number | undefined {
  if (!versionSpec?.trim()) return undefined;
  const match = versionSpec.trim().replace(/^[\^~>=<]+/, '').match(/^(\d+)/);
  return match ? Number(match[1]) : undefined;
}

function getDeclaredPackageVersion(pkg: PackageJsonLike, name: string): string | undefined {
  return pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
}

function readInstalledMajor(cwd: string, packageName: string): number | undefined {
  const pkgJson = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgJson)) return undefined;
  try {
    const req = createRequire(pkgJson);
    const installed = req(`${packageName}/package.json`) as { version?: string };
    return parseMajor(installed.version);
  } catch {
    return undefined;
  }
}

function resolvePackageMajor(cwd: string, pkg: PackageJsonLike, packageName: string): number | undefined {
  return readInstalledMajor(cwd, packageName) ?? parseMajor(getDeclaredPackageVersion(pkg, packageName));
}

export interface AiStackIncompatibility {
  package: string;
  reason: string;
}

export function findOutdatedAiStackInPackageJson(
  pkg: PackageJsonLike,
  required: Record<string, string>,
): string[] {
  const outdated: string[] = [];
  for (const [name, minSpec] of Object.entries(required)) {
    const declared = getDeclaredPackageVersion(pkg, name);
    if (!declared) continue;
    const declaredMajor = parseMajor(declared);
    const minMajor = parseMajor(minSpec);
    if (declaredMajor != null && minMajor != null && declaredMajor < minMajor) {
      outdated.push(name);
    }
  }
  return outdated;
}

export function findInstalledAiStackIncompatibilities(
  cwd: string,
  pkg: PackageJsonLike,
  locale: Locale = 'zh-CN'
): AiStackIncompatibility[] {
  const aiMajor = resolvePackageMajor(cwd, pkg, 'ai');
  if (aiMajor == null || aiMajor >= 7) return [];

  const issues: AiStackIncompatibility[] = [];
  if (aiMajor < 7) {
    issues.push({
      package: 'ai',
      reason: wizardText(locale, "ai@6 与 @ai-sdk/openai-compatible@3（v4 model spec）不兼容，请升级 ai 至 ^7.0.35"),
    });
  }

  for (const [name, threshold] of Object.entries(AI7_REQUIRED_SDK_MAJOR)) {
    const major = resolvePackageMajor(cwd, pkg, name);
    if (major == null || major < threshold) continue;
    issues.push({
      package: name,
      reason: wizardText(locale, "{v0}@{v1} 需要 ai@7（当前 ai@{v2}）", [name, major, aiMajor]),
    });
  }

  return issues;
}

/** 启用 AI 时将写入 package.json 的依赖名（用于向导提示与 CLI 输出） */
export function listAIDependencyNames(provider?: string, options?: { includeMcp?: boolean }): string[] {
  const names = ['@zhin.js/agent', 'zod', 'ai'];
  if (options?.includeMcp === true) {
    names.push('@modelcontextprotocol/sdk');
  }
  const sdk = providerSdkPackage(provider);
  if (sdk && !names.includes(sdk.pkg)) {
    names.push(sdk.pkg);
  }
  return names;
}

export function formatAIDependencyHint(provider?: string, options?: { includeMcp?: boolean }): string {
  return listAIDependencyNames(provider, options).join(', ');
}

export interface PackageJsonLike {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** AI can start empty; the graph is configured after startup. */
export function isAiEnabledInConfig(config: { ai?: unknown }): boolean {
  return Boolean(config.ai && typeof config.ai === 'object' && !Array.isArray(config.ai)
    && (config.ai as Record<string, unknown>).enabled !== false);
}

/** Presentation only: resolve the explicitly selected import-plan chat Driver. */
export function resolveAgentProviderFromPlan(proposal: unknown): string | undefined {
  const plan = proposal as { services?: Record<string, { driver?: string | { id?: string } }>; accounts?: Record<string, { service?: string }>; profiles?: Record<string, { account?: string }>; purposes?: { chat?: { profile?: string } } } | undefined;
  const profileId = plan?.purposes?.chat?.profile;
  const accountId = profileId ? plan?.profiles?.[profileId]?.account : undefined;
  const serviceId = accountId ? plan?.accounts?.[accountId]?.service : undefined;
  const driver = serviceId ? plan?.services?.[serviceId]?.driver : undefined;
  return typeof driver === 'string' ? driver : driver?.id;
}

function aiConfigNeedsMcp(ai: Record<string, unknown>): boolean {
  if (ai.memoryMcp === true) return true;
  const servers = ai.mcpServers;
  return Array.isArray(servers) && servers.length > 0;
}

/** 根据 zhin.config 的 ai 段推导应安装的 production 依赖 */
export function getRequiredAIDependenciesForConfig(config: { ai?: unknown }, proposal?: unknown): Record<string, string> {
  if (!isAiEnabledInConfig(config)) return {};
  const ai = config.ai as Record<string, unknown>;
  const setup: AISetupConfig = {
    enabled: true,
    agentProvider: resolveAgentProviderFromPlan(proposal),
    memoryMcp: aiConfigNeedsMcp(ai),
  };
  const deps = {
    ...getAIDependencies(setup),
    ...collectSdkPackagesFromPlan(proposal),
  };
  if (!aiConfigNeedsMcp(ai)) {
    delete deps['@modelcontextprotocol/sdk'];
  }
  return deps;
}

export function findMissingPackageDependencies(
  pkg: PackageJsonLike,
  required: Record<string, string>,
): string[] {
  const declared = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
  return Object.keys(required).filter((name) => !declared.has(name));
}

export function findUnresolvedPackageInstalls(cwd: string, packageNames: string[]): string[] {
  const pkgJson = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgJson)) return [...packageNames];
  const req = createRequire(pkgJson);
  const missing: string[] = [];
  for (const name of packageNames) {
    try {
      req.resolve(`${name}/package.json`);
    } catch {
      // exports map 未暴露 ./package.json（ERR_PACKAGE_PATH_NOT_EXPORTED，如 zhin.js）
      // 时 resolve 必炸，退到 node_modules 文件系统判断（pnpm 顶层 symlink 可直达）。
      if (!fs.existsSync(path.join(cwd, 'node_modules', name, 'package.json'))) {
        missing.push(name);
      }
    }
  }
  return missing;
}

export interface AIDependencyDiagnosis {
  enabled: true;
  provider?: string;
  required: Record<string, string>;
  missingFromPackageJson: string[];
  outdatedInPackageJson: string[];
  incompatibleInstalled: AiStackIncompatibility[];
  notInstalled: string[];
}

export function packagesNeedingAiStackFix(diagnosis: AIDependencyDiagnosis): string[] {
  const names = new Set<string>([
    ...diagnosis.missingFromPackageJson,
    ...diagnosis.outdatedInPackageJson,
  ]);
  for (const issue of diagnosis.incompatibleInstalled) {
    names.add(issue.package);
  }
  if (diagnosis.incompatibleInstalled.some((issue) => issue.package !== 'ai')) {
    names.add('ai');
  }
  return [...names];
}

export function diagnoseAIDependencies(
  cwd: string,
  config: { ai?: unknown },
  pkg?: PackageJsonLike,
  locale: Locale = 'zh-CN',
  proposal?: unknown,
): AIDependencyDiagnosis | null {
  if (!isAiEnabledInConfig(config)) return null;
  let resolvedProposal = proposal;
  if (resolvedProposal === undefined) {
    const planPath = path.join(cwd, 'ai.plan.yml');
    if (fs.existsSync(planPath)) {
      try {
        resolvedProposal = yaml.parse(fs.readFileSync(planPath, 'utf8'));
      } catch {
        // Ignore malformed ai.plan.yml in dependency diagnostics
      }
    }
  }
  const required = getRequiredAIDependenciesForConfig(config, resolvedProposal);
  const provider = resolveAgentProviderFromPlan(resolvedProposal);
  const packageJsonPath = path.join(cwd, 'package.json');
  const packageJson = pkg ?? (fs.existsSync(packageJsonPath) ? fs.readJsonSync(packageJsonPath) as PackageJsonLike : {});
  const missingFromPackageJson = findMissingPackageDependencies(packageJson, required);
  const outdatedInPackageJson = findOutdatedAiStackInPackageJson(packageJson, required);
  const incompatibleInstalled = findInstalledAiStackIncompatibilities(cwd, packageJson, locale);
  const declared = Object.keys(required).filter((name) => !missingFromPackageJson.includes(name));
  const notInstalled = findUnresolvedPackageInstalls(cwd, declared);
  return {
    enabled: true,
    ...(provider ? { provider } : {}),
    required,
    missingFromPackageJson,
    outdatedInPackageJson,
    incompatibleInstalled,
    notInstalled,
  };
}

/**
 * `pnpm add <specs>` that runs as printed in `cwd`: a scaffolded project is a pnpm workspace root
 * (`pnpm-workspace.yaml`), where pnpm refuses a plain `pnpm add` (`ERR_PNPM_ADDING_TO_ROOT`)
 * unless `-w` says the root package is meant.
 */
export function formatPnpmAddCommand(specs: readonly string[], cwd?: string): string {
  const workspaceRoot = cwd !== undefined && fs.existsSync(path.join(cwd, 'pnpm-workspace.yaml'));
  return `pnpm add${workspaceRoot ? ' -w' : ''} ${specs.join(' ')}`;
}

export function formatAIDependencyFixCommand(packages: string[], required: Record<string, string>, cwd?: string): string {
  if (packages.length === 0) return 'pnpm install';
  const specs = packages.map((name) => `${name}@${required[name] ?? 'latest'}`);
  return formatPnpmAddCommand(specs, cwd);
}

/**
 * AI 启用时安装 agent 栈 + 所选 provider 的 @ai-sdk/*。
 * `@modelcontextprotocol/sdk` 仅在 memoryMcp / mcpServers 时写入（与 doctor 对齐）。
 */
export function getAIDependencies(ai?: AISetupConfig): Record<string, string> {
  if (!ai?.enabled) return {};

  const deps: Record<string, string> = {
    '@zhin.js/agent': AI_STACK_VERSIONS['@zhin.js/agent'],
    zod: AI_STACK_VERSIONS.zod,
    ai: AI_STACK_VERSIONS.ai,
    ...collectSdkPackagesFromSetup(ai),
  };
  const needsMcp = ai.memoryMcp === true
    || (Array.isArray(ai.mcpServers) && ai.mcpServers.length > 0);
  if (needsMcp) {
    deps['@modelcontextprotocol/sdk'] = AI_STACK_VERSIONS['@modelcontextprotocol/sdk'];
  }

  return deps;
}

/**
 * AI 会话持久化默认开启时，若用户未选数据库则自动补 SQLite（零配置、与 inbox 一致）。
 * 只用于新建项目：已有项目没写 `database` 时数据在 `.zhin/data.sqlite`，补别的文件等于换库。
 * `-y` Stable 路径 intentionally 无数据库，与 examples/minimal-bot 对齐，此处跳过。
 */
export function ensureDatabaseForAI(options: InitOptions): void {
  if (options.yes) return;
  if (!options.ai?.enabled) return;
  if (options.database) return;

  const useDatabase = options.ai.sessions?.useDatabase !== false;
  if (!useDatabase) return;

  options.database = {
    dialect: 'sqlite',
    filename: './data/bot.db',
    mode: 'wal',
  };
}

/**
 * 所选适配器（如 GitHub）需要 database 时自动补 SQLite。只用于新建项目，原因同 {@link ensureDatabaseForAI}。
 */
export function ensureDatabaseForAdapters(options: InitOptions): void {
  if (options.yes) return;
  if (options.database) return;
  if (!options.adapters?.requiresDatabase) return;

  options.database = {
    dialect: 'sqlite',
    filename: './data/bot.db',
    mode: 'wal',
  };
}
