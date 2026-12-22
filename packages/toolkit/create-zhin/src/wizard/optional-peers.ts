import { createRequire } from 'node:module';
import { wizardText } from './messages.js';
import fs from 'fs-extra';
import path from 'node:path';
import { readPluginConfigurationMap, type Locale } from '@zhin.js/kernel';
import { scaffoldDependencyRange } from './stack-version-ranges.js';
import { findMissingPackageDependencies, findUnresolvedPackageInstalls, type PackageJsonLike } from './project-deps.js';

export const SPEECH_PACKAGE = '@zhin.js/speech';
const COMPONENTS_PACKAGE = '@zhin.js/components';
/** `@zhin.js/components/html` renders; the engine is its optional peer, so a project declares both. */
export const HTML_RENDERER_PACKAGES = [COMPONENTS_PACKAGE, '@pixel.js/shotium'] as const;

/** 默认 html/markdown policy 为 image 的 adapter context 名 */
export const ADAPTERS_PREFER_HTML_IMAGE = new Set([
  'kook',
  'qq',
  'weixin-ilink',
  'email',
]);

export interface OptionalPeerDiagnosis {
  packageNames: readonly string[];
  required: boolean;
  reason: string;
  missingFromPackageJson: string[];
  notInstalled: string[];
  /** Installed, but too old to have the subpath that is needed: its range has to be rewritten. */
  outdated: string[];
}

export interface OptionalPeersDiagnosis {
  speech?: OptionalPeerDiagnosis;
  htmlRenderer?: OptionalPeerDiagnosis;
}

function readSpeechStrategy(config: Record<string, unknown>): string | undefined {
  const ai = config.ai;
  if (!ai || typeof ai !== 'object' || Array.isArray(ai)) return undefined;
  const multimodal = (ai as Record<string, unknown>).multimodal;
  if (!multimodal || typeof multimodal !== 'object' || Array.isArray(multimodal)) return undefined;
  const audio = (multimodal as Record<string, unknown>).audio;
  if (!audio || typeof audio !== 'object' || Array.isArray(audio)) return undefined;
  const strategy = (audio as Record<string, unknown>).strategy;
  return strategy != null ? String(strategy) : undefined;
}

function configUsesHtmlImageAdapter(config: Record<string, unknown>): boolean {
  for (const instanceKey of Object.keys(readPluginConfigurationMap(config))) {
    if (ADAPTERS_PREFER_HTML_IMAGE.has(instanceKey)) return true;
    for (const ctx of ADAPTERS_PREFER_HTML_IMAGE) {
      if (instanceKey.includes(`adapter-${ctx}`)) return true;
    }
  }
  const endpoints = Array.isArray(config.endpoints) ? config.endpoints : [];
  for (const ep of endpoints) {
    if (!ep || typeof ep !== 'object' || Array.isArray(ep)) continue;
    const context = (ep as Record<string, unknown>).context;
    if (typeof context === 'string' && ADAPTERS_PREFER_HTML_IMAGE.has(context)) {
      return true;
    }
  }
  return false;
}

/** Whether the package installed in the project (read from its files, never loaded) lacks an export subpath. */
function installedWithoutExport(cwd: string, packageName: string, subpath: string): boolean {
  try {
    const manifestPath = createRequire(path.join(cwd, 'package.json')).resolve(`${packageName}/package.json`);
    const manifest = fs.readJsonSync(manifestPath) as { exports?: Record<string, unknown> };
    return manifest.exports?.[subpath] === undefined;
  } catch (error) {
    // `@zhin.js/components` releases without `/html` do not export their package.json either.
    return (error as NodeJS.ErrnoException).code === 'ERR_PACKAGE_PATH_NOT_EXPORTED';
  }
}

/** Packages whose range has to be written to package.json (absent, or installed too old). */
export function optionalPeersToDeclare(diagnosis: OptionalPeerDiagnosis): string[] {
  return [...new Set([...diagnosis.missingFromPackageJson, ...diagnosis.outdated])];
}

/** Everything that keeps the peer from working. */
export function optionalPeerProblems(diagnosis: OptionalPeerDiagnosis): string[] {
  return [...new Set([...optionalPeersToDeclare(diagnosis), ...diagnosis.notInstalled])];
}

function diagnosePeer(
  cwd: string,
  pkg: PackageJsonLike,
  packageNames: readonly string[],
  required: boolean,
  reason: string,
): OptionalPeerDiagnosis | undefined {
  if (!required) return undefined;
  const requiredDeps = Object.fromEntries(packageNames.map((name) => [name, 'latest']));
  const missingFromPackageJson = findMissingPackageDependencies(pkg, requiredDeps);
  const declared = packageNames.filter((n) => !missingFromPackageJson.includes(n));
  const notInstalled = findUnresolvedPackageInstalls(cwd, declared);
  return {
    packageNames,
    required: true,
    reason,
    missingFromPackageJson,
    notInstalled,
    // Releases of the component package before the renderer moved in still satisfy a `^1.2.x` range.
    outdated: declared.includes(COMPONENTS_PACKAGE) && !notInstalled.includes(COMPONENTS_PACKAGE)
      && installedWithoutExport(cwd, COMPONENTS_PACKAGE, './html') ? [COMPONENTS_PACKAGE] : [],
  };
}

/** 按 zhin.config 推断 optional peer（speech / HTML 渲染）是否应安装 */
export function diagnoseOptionalPeers(
  cwd: string,
  config: Record<string, unknown>,
  pkg?: PackageJsonLike,
  locale: Locale = 'zh-CN'
): OptionalPeersDiagnosis {
  const packageJsonPath = path.join(cwd, 'package.json');
  const packageJson = pkg ?? (fs.existsSync(packageJsonPath)
    ? fs.readJsonSync(packageJsonPath) as PackageJsonLike
    : {});

  const speechRequired =
    config.speech != null && typeof config.speech === 'object'
    || readSpeechStrategy(config) === 'transcribe';

  const htmlRendererRequired =
    config.htmlRenderer != null && typeof config.htmlRenderer === 'object'
    || configUsesHtmlImageAdapter(config);

  const speech = diagnosePeer(
    cwd,
    packageJson,
    [SPEECH_PACKAGE],
    speechRequired,
    speechRequired
      ? (readSpeechStrategy(config) === 'transcribe'
        ? wizardText(locale, "ai.multimodal.audio.strategy 为 transcribe")
        : wizardText(locale, "已配置 speech:"))
      : '',
  );

  const htmlRenderer = diagnosePeer(
    cwd,
    packageJson,
    HTML_RENDERER_PACKAGES,
    htmlRendererRequired,
    htmlRendererRequired
      ? (config.htmlRenderer != null
        ? wizardText(locale, "已配置 htmlRenderer:")
        : wizardText(locale, "adapter 出站 policy 使用 html/markdown→image"))
      : '',
  );

  return { speech, htmlRenderer };
}

export function formatOptionalPeerFixCommand(diagnosis: OptionalPeerDiagnosis): string {
  const unique = optionalPeerProblems(diagnosis);
  if (unique.length === 0) return 'pnpm install';
  // The engine is a 0.x third-party package: install the range the renderer declares, not `latest`.
  // Double quotes, because an unquoted `^` is an escape character in cmd.exe.
  const spec = (name: string): string => name === '@pixel.js/shotium' ? `"${name}@${scaffoldDependencyRange(name)}"` : `${name}@latest`;
  return `pnpm add ${unique.map(spec).join(' ')}`;
}

export function getOptionalPeerDependencies(config: Record<string, unknown>, locale: Locale = 'zh-CN'): Record<string, string> {
  const peers = diagnoseOptionalPeers(process.cwd(), config, undefined, locale);
  const deps: Record<string, string> = {};
  if (peers.speech?.required) deps[SPEECH_PACKAGE] = 'latest';
  if (peers.htmlRenderer?.required) for (const name of HTML_RENDERER_PACKAGES) deps[name] = scaffoldDependencyRange(name);
  return deps;
}
