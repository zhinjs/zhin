import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import type { BuildOptions, BuildResult, Plugin as EsbuildPlugin } from 'esbuild';
import type ts from 'typescript';
import { resolveBlueprintRelativeImport, transpileBlueprintGraph } from './blueprint-transpile.js';
import {
  assertPageLocalName,
  buildBlueprintFromSpec,
  createAdapterConsolePage,
  createCommentReviewPage,
  createDeclarativePage,
  defineAdapterPage,
  defineCommentReviewPage,
  definePage,
  definePageBlueprint,
  evaluateDeclarativeValue,
  isConsoleBlueprint,
  isDeclarativeValueExpr,
  normalizeClientModuleArtifact,
  normalizePageMetadata,
  pageRoute,
  projectBlueprintToCliPanel,
  projectBlueprintToImCard,
  resolveDataPath,
  resolveDeclarativeText,
  type ClientModuleArtifact,
  type ConsoleAdapterPageBlueprint,
  type ConsolePageBlueprint,
} from '@zhin.js/console/plugin';
import { type ClientModuleRequest, rootPluginId, type Locale } from '@zhin.js/kernel';
import { ArtifactInputs, ClientArtifactCache } from './artifact-cache.js';
import { readClientMetadata } from './metadata-worker.js';
import {
  ALLOWED_ESM_CANONICAL,
  rewriteBareImportsForBrowser,
  type RewriteBareImportsOptions,
} from '../node/esmForBrowser.js';
import {
  CONSOLE_UI_MODULE,
  VERSIONED_SHARED_MODULES,
  importedNames,
  peerRangeForPage,
  type SharedModuleRequest,
} from '../node/shared-modules.js';
import type {
  ClientArtifactManifest,
  ClientArtifactRecord,
  ClientBuildEntry,
  ClientModuleLoader,
  TypeScriptClientBuilderOptions,
} from './types.js';

const pageFeature = 'zhin.page';
const layoutFeature = 'zhin.layout';

/** Host-shared React/router graph — never bundle (single instance via `/esm/*`). */
const BROWSER_EXTERNALS = [...ALLOWED_ESM_CANONICAL];

/**
 * Browser-only stubs for build-time contracts. Page `meta` is already extracted by
 * static-metadata; the runtime only needs `definePage`/`defineLayout` as identity so
 * we never leave a bare `@zhin.js/*` import for the browser to resolve.
 */
const CONSOLE_CONTRACT_STUB = [
  'export function definePage(metadata = {}) { return metadata; }',
  'export function defineLayout(metadata = {}) { return metadata; }',
  'export function normalizePageMetadata(_name, metadata) { return metadata; }',
  'export function normalizeClientModuleArtifact(value) { return value; }',
  'export function resolveDeclarativeText(text, locale = "en") {',
  '  if (!text) return "";',
  '  if (typeof text === "string") return text;',
  '  if (locale === "en") return text.en ?? text["zh-CN"] ?? text.zh ?? "";',
  '  return text["zh-CN"] ?? text.zh ?? text.en ?? "";',
  '}',
  'export function isDeclarativeValueExpr(value) {',
  '  if (!value || typeof value !== "object" || Array.isArray(value)) return false;',
  '  return typeof value.$path === "string" || typeof value.$count === "string" || (value.$sum !== null && typeof value.$sum === "object") || (value.$format !== undefined && Array.isArray(value.$args ?? value.args)) || (value.$map !== null && typeof value.$map === "object") || (value.$join !== null && typeof value.$join === "object") || Array.isArray(value.$coalesce) || typeof value.$i18n === "string" || typeof value.$cron === "string";',
  '}',
  'export function pickLocalizedDataValue(value, locale) {',
  '  if (!value || typeof value !== "object" || Array.isArray(value)) return value;',
  '  return locale === "en" ? (value.en ?? value["zh-CN"] ?? value.zh) : (value["zh-CN"] ?? value.zh ?? value.en);',
  '}',
  'export function resolveDataPath(data, path) {',
  '  if (!data || typeof data !== "object" || !path) return undefined;',
  '  if (Object.prototype.hasOwnProperty.call(data, path)) return data[path];',
  '  let cursor = data;',
  '  for (const seg of String(path).split(".").filter(Boolean)) {',
  '    if (cursor == null) return undefined;',
  '    if (Array.isArray(cursor) && seg === "length") return cursor.length;',
  '    if (typeof cursor !== "object") return undefined;',
  '    cursor = Object.prototype.hasOwnProperty.call(cursor, seg) ? cursor[seg] : undefined;',
  '  }',
  '  return cursor;',
  '}',
  'export function evaluateDeclarativeValue(exprOrKey, data, locale = "en") {',
  '  if (exprOrKey == null) return undefined;',
  '  if (typeof exprOrKey === "string") return resolveDataPath(data, exprOrKey);',
  '  if (!isDeclarativeValueExpr(exprOrKey)) return exprOrKey;',
  '  if (typeof exprOrKey.$path === "string") { const v = resolveDataPath(data, exprOrKey.$path); return (v != null && v !== "") ? v : exprOrKey.fallback; }',
  '  if (typeof exprOrKey.$count === "string") { const t = resolveDataPath(data, exprOrKey.$count); return Array.isArray(t) ? t.length : (t && typeof t === "object" ? Object.keys(t).length : (typeof t === "number" ? t : 0)); }',
  '  if (exprOrKey.$sum && typeof exprOrKey.$sum === "object") { const l = exprOrKey.$sum.path ? resolveDataPath(data, exprOrKey.$sum.path) : undefined; return (!Array.isArray(l) || !exprOrKey.$sum.field) ? 0 : l.reduce((a, it) => { let raw = resolveDataPath(it, exprOrKey.$sum.field); if (raw === undefined && exprOrKey.$sum.field === "pendingCount") raw = resolveDataPath(it, "drafts.length"); const n = Number(raw); return a + (Number.isFinite(n) ? n : 0); }, 0); }',
  '  const fmtArgs = Array.isArray(exprOrKey.args) ? exprOrKey.args : (Array.isArray(exprOrKey.$args) ? exprOrKey.$args : undefined);',
  '  if (exprOrKey.$format !== undefined && fmtArgs) { const tpl = resolveDeclarativeText(exprOrKey.$format, locale); const vals = fmtArgs.map((p) => resolveDataPath(data, p)); if (vals.length > 0 && vals.every((v) => v == null || v === "")) return undefined; return tpl.replace(/\\{(\\d+)\\}/gu, (_m, idx) => vals[Number(idx)] == null ? "" : String(vals[Number(idx)])); }',
  '  if (exprOrKey.$map && typeof exprOrKey.$map === "object") { const rv = exprOrKey.$map.path ? resolveDataPath(data, exprOrKey.$map.path) : undefined; if (rv != null && exprOrKey.$map.cases && Object.prototype.hasOwnProperty.call(exprOrKey.$map.cases, String(rv))) return resolveDeclarativeText(exprOrKey.$map.cases[String(rv)], locale); if (exprOrKey.$map.default !== undefined) return resolveDeclarativeText(exprOrKey.$map.default, locale); return rv; }',
  '  if (exprOrKey.$join && typeof exprOrKey.$join === "object") { const l = exprOrKey.$join.path ? resolveDataPath(data, exprOrKey.$join.path) : undefined; if (!Array.isArray(l) || l.length === 0) return exprOrKey.$join.empty !== undefined ? resolveDeclarativeText(exprOrKey.$join.empty, locale) : "—"; return l.map((it) => String(it ?? "")).join(exprOrKey.$join.sep ?? ", "); }',
  '  if (Array.isArray(exprOrKey.$coalesce)) { for (const c of exprOrKey.$coalesce) { const v = resolveDataPath(data, c); if (v != null && v !== "") return v; } return exprOrKey.fallback; }',
  '  if (typeof exprOrKey.$i18n === "string") { const v = pickLocalizedDataValue(resolveDataPath(data, exprOrKey.$i18n), locale); return (v != null && v !== "") ? v : exprOrKey.fallback; }',
  '  if (typeof exprOrKey.$cron === "string") { const raw = resolveDataPath(data, exprOrKey.$cron); if (raw == null || raw === "") return undefined; return describeCron(raw, locale) ?? String(raw); }',
  '  return undefined;',
  '}',
  // Same reading as `describeCron` in @zhin.js/console/plugin (kept in step by a test).
  'export function describeCron(expression, locale) {',
  '  const parts = String(expression ?? "").trim().split(/\\s+/u);',
  '  if (parts.length !== 5 && parts.length !== 6) return undefined;',
  '  const [sec, min, hour, dom, mon, dow] = parts.length === 6 ? parts : ["0", ...parts];',
  '  const en = locale === "en";',
  '  const step = (f) => /^\\*\\/([1-9]\\d*)$/u.exec(f)?.[1];',
  '  const fixed = (f, max) => (/^\\d+$/u.test(f) && Number(f) <= max ? Number(f) : undefined);',
  '  const clock = (h, m) => String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");',
  '  if (dom !== "*" || mon !== "*") return undefined;',
  '  const s = fixed(sec, 59), m = fixed(min, 59), h = fixed(hour, 23);',
  '  if (dow === "*") {',
  '    if (step(sec) && min === "*" && hour === "*") return en ? "Every " + step(sec) + " seconds" : "每 " + step(sec) + " 秒";',
  '    if (sec === "*" && min === "*" && hour === "*") return en ? "Every second" : "每秒";',
  '    if (s === undefined) return undefined;',
  '    if (min === "*" && hour === "*") return en ? "Every minute" : "每分钟";',
  '    if (step(min) && hour === "*") return en ? "Every " + step(min) + " minutes" : "每 " + step(min) + " 分钟";',
  '    if (m !== undefined && hour === "*") return en ? "Hourly at minute " + m : "每小时第 " + m + " 分";',
  '    if (m === 0 && step(hour)) return en ? "Every " + step(hour) + " hours" : "每 " + step(hour) + " 小时";',
  '    if (m !== undefined && h !== undefined) return en ? "Daily at " + clock(h, m) : "每天 " + clock(h, m);',
  '    return undefined;',
  '  }',
  '  const day = fixed(dow, 7);',
  '  if (day !== undefined && s !== undefined && m !== undefined && h !== undefined) {',
  '    const names = en ? ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];',
  '    return en ? "Every " + names[day % 7] + " at " + clock(h, m) : "每" + names[day % 7] + " " + clock(h, m);',
  '  }',
  '  return undefined;',
  '}',
  'export function isConsoleBlueprint(value) {',
  '  return Boolean(value && typeof value === "object" && (value.kind === "zhin.console.page-blueprint" || value.kind === "zhin.console.adapter-page"));',
  '}',
  'export function buildBlueprintFromSpec(spec = {}) {',
  '  if (spec && spec.kind === "zhin.console.page-blueprint") {',
  '    return {',
  '      kind: "zhin.console.page-blueprint",',
  '      version: 1,',
  '      title: spec.title,',
  '      ...(spec.titleI18n ? { titleI18n: { ...spec.titleI18n } } : {}),',
  '      ...(spec.description !== undefined ? { description: spec.description } : {}),',
  '      dataSource: { action: spec.dataSource?.action ?? "status" },',
  '      sections: [...(spec.sections ?? [])],',
  '      ...(spec.spec !== undefined ? { spec: spec.spec } : {}),',
  '      ...(spec.reviewSpec !== undefined ? { reviewSpec: spec.reviewSpec } : {}),',
  '    };',
  '  }',
  '  const sections = [];',
  '  if (Array.isArray(spec.stats) && spec.stats.length > 0) {',
  '    sections.push({ type: "stats", id: "runtime-stats", title: "Runtime Stats", items: spec.stats.map((s, i) => ({ key: s.key ?? (typeof s.value === "string" ? s.value : "stat-" + i), label: resolveDeclarativeText(s.label, "en"), ...(typeof s.value === "string" ? { dataKey: s.value } : {}), ...(isDeclarativeValueExpr(s.value) ? { expr: s.value } : {}) })) });',
  '  }',
  '  for (const [idx, sec] of (spec.sections ?? []).entries()) {',
  '    const id = sec.id ?? ("section-" + idx);',
  '    const title = resolveDeclarativeText(sec.title, "en");',
  '    if (sec.columns !== undefined || sec.items !== undefined) {',
  '      const preferredRowKey = sec.columns?.find((c) => c.key === "id" || c.key === "key" || c.key === "ownerKey")?.key ?? "id";',
  '      sections.push({ type: "table", id, title, ...(typeof sec.items === "string" ? { dataKey: sec.items } : {}), rowKey: preferredRowKey, columns: (sec.columns ?? []).map((c) => ({ key: c.key, label: resolveDeclarativeText(c.label, "en") })) });',
  '    } else if (sec.entries !== undefined) {',
  '      sections.push({ type: "entries", id, title, ...(Array.isArray(sec.entries) ? { entries: sec.entries.map((e) => { const dk = e.dataKey ?? (isDeclarativeValueExpr(e.value) && typeof e.value.$path === "string" ? e.value.$path : undefined); return { label: resolveDeclarativeText(e.label, "en"), value: isDeclarativeValueExpr(e.value) ? "" : String(e.value ?? ""), ...(dk ? { dataKey: dk } : {}), ...(isDeclarativeValueExpr(e.value) ? { expr: e.value } : {}) }; }) } : {}) });',
  '    } else {',
  '      sections.push({ type: "custom", id, ...(title ? { title } : {}) });',
  '    }',
  '  }',
  '  if (Array.isArray(spec.actions) && spec.actions.length > 0) {',
  '    sections.push({ type: "actions", id: "actions", title: "Actions", items: spec.actions.map((a) => ({ label: resolveDeclarativeText(a.label, "en"), action: a.name, name: a.name, ...(a.description !== undefined ? { description: resolveDeclarativeText(a.description, "en") } : {}), ...(a.variant !== undefined ? { variant: a.variant } : {}), ...(a.confirm !== undefined ? { confirm: a.confirm } : {}), ...(a.confirmLabel !== undefined ? { confirmLabel: a.confirmLabel } : {}), ...(a.fields !== undefined ? { fields: a.fields } : {}), ...(a.params !== undefined ? { params: a.params } : {}), ...(a.disabled !== undefined ? { disabled: a.disabled } : {}), ...(a.successMessage !== undefined ? { successMessage: a.successMessage } : {}) })) });',
  '  }',
  '  const titleI18n = typeof spec.title === "object" && spec.title !== null ? { "zh-CN": spec.title["zh-CN"] ?? spec.title.zh, ...(spec.title.en ? { en: spec.title.en } : {}) } : undefined;',
  '  return {',
  '    kind: "zhin.console.page-blueprint",',
  '    version: 1,',
  '    title: resolveDeclarativeText(spec.title, "en"),',
  '    ...(titleI18n ? { titleI18n } : {}),',
  '    ...(spec.description ? { description: resolveDeclarativeText(spec.description, "en") } : {}),',
  '    dataSource: { action: spec.statusMethod ?? "status" },',
  '    sections,',
  '    spec,',
  '    ...(spec.reviewSpec !== undefined ? { reviewSpec: spec.reviewSpec } : {}),',
  '  };',
  '}',
  'export function definePageBlueprint(spec = {}) {',
  '  const bp = buildBlueprintFromSpec(spec);',
  '  const fn = function BlueprintPage(props) {',
  '    if (typeof globalThis !== "undefined" && typeof globalThis.__ZHIN_RENDER_BLUEPRINT__ === "function" && props !== undefined) {',
  '      return globalThis.__ZHIN_RENDER_BLUEPRINT__(bp, props);',
  '    }',
  '    return bp;',
  '  };',
  '  return Object.assign(fn, bp);',
  '}',
  'export function createDeclarativePage(spec = {}) { return definePageBlueprint(spec); }',
  'export function defineAdapterPage(adapterKey) {',
  '  const bp = { kind: "zhin.console.adapter-page", version: 1, adapterKey: String(adapterKey ?? ""), dataSource: { action: "status" } };',
  '  const fn = function AdapterConsoleRoute(props) {',
  '    if (typeof globalThis !== "undefined" && typeof globalThis.__ZHIN_RENDER_ADAPTER_PAGE__ === "function" && props !== undefined) {',
  '      return globalThis.__ZHIN_RENDER_ADAPTER_PAGE__(bp, props);',
  '    }',
  '    return bp;',
  '  };',
  '  return Object.assign(fn, bp);',
  '}',
  'export function createAdapterConsolePage(adapterKey) { return defineAdapterPage(adapterKey); }',
  'export function defineCommentReviewPage(reviewSpec = {}) {',
  '  if (typeof globalThis !== "undefined" && typeof globalThis.__ZHIN_DEFINE_COMMENT_REVIEW_PAGE__ === "function") {',
  '    const delegated = globalThis.__ZHIN_DEFINE_COMMENT_REVIEW_PAGE__(reviewSpec);',
  '    if (delegated && (typeof delegated === "function" || typeof delegated === "object")) {',
  '      return Object.assign(delegated, { reviewSpec });',
  '    }',
  '  }',
  '  const zhTitle = ((reviewSpec.platform && reviewSpec.platform.zh) ? reviewSpec.platform.zh : "评论") + "评论审批";',
  '  const enTitle = ((reviewSpec.platform && reviewSpec.platform.en) ? reviewSpec.platform.en : "Comment") + " comment review";',
  '  const loginActions = reviewSpec.loginMode === "cookie-check"',
  '    ? [{ name: "login-check", label: { zh: "重新检查登录", en: "Check login again" } }]',
  '    : [',
  '        { name: "login", label: { zh: "扫码登录", en: "Sign in with QR code" }, variant: "primary" },',
  '        { name: "login-cancel", label: { zh: "取消扫码", en: "Cancel QR login" }, variant: "ghost" },',
  '        { name: "logout", label: { zh: "退出登录", en: "Sign out" }, variant: "secondary" },',
  '      ];',
  '  const bp = Object.assign(buildBlueprintFromSpec({',
  '    pluginId: reviewSpec.adapter,',
  '    title: { zh: zhTitle, "zh-CN": zhTitle, en: enTitle },',
  '    statusMethod: "status",',
  '    pollMs: reviewSpec.pollMs ?? 10000,',
  '    ...(reviewSpec.dictionary ? { dictionary: reviewSpec.dictionary } : {}),',
  '    stats: [',
  '      { key: "endpoints", label: { zh: "账号数", en: "Accounts" }, value: { $count: "endpoints" } },',
  '      { key: "pendingDrafts", label: { zh: "待审草稿", en: "Pending drafts" }, value: { $sum: { path: "endpoints", field: "pendingCount" } } },',
  '    ],',
  '    sections: [{ id: "endpoints", title: { zh: "评论账号与待审草稿", en: "Accounts & Pending Drafts" }, items: "endpoints", columns: [{ key: "id", label: { zh: "账号", en: "Account" } }, { key: "sendMode", label: { zh: "发送模式", en: "Send Mode" } }, { key: "pendingCount", label: { zh: "待审数", en: "Pending" } }] }],',
  '    actions: [',
  '      ...loginActions,',
  '      { name: "edit", label: { zh: "修改草稿", en: "Edit draft" }, fields: [{ key: "id", label: { zh: "草稿 ID", en: "Draft ID" }, required: true }, { key: "message", label: { zh: "回复内容", en: "Reply content" }, required: true }] },',
  '      { name: "send", label: { zh: "发送草稿", en: "Send draft" }, variant: "primary", fields: [{ key: "id", label: { zh: "草稿 ID", en: "Draft ID" }, required: true }] },',
  '      { name: "drop", label: { zh: "丢弃草稿", en: "Discard draft" }, variant: "danger", confirm: { zh: "确认丢弃该草稿？", en: "Discard this draft?" }, fields: [{ key: "id", label: { zh: "草稿 ID", en: "Draft ID" }, required: true }] },',
  '    ],',
  '  }), { reviewSpec });',
  '  const fn = function CommentReviewBlueprintPage(props) {',
  '    if (typeof globalThis !== "undefined" && typeof globalThis.__ZHIN_RENDER_BLUEPRINT__ === "function" && props !== undefined) {',
  '      return globalThis.__ZHIN_RENDER_BLUEPRINT__(bp, props);',
  '    }',
  '    return bp;',
  '  };',
  '  return Object.assign(fn, bp);',
  '}',
  'export function createCommentReviewPage(reviewSpec = {}) { return defineCommentReviewPage(reviewSpec); }',
].join('\n');

const PURE_CONSOLE_CONTRACT_TARGET: Readonly<Record<string, unknown>> = Object.freeze({
  definePage: (metadata: Record<string, unknown> = {}) => Object.freeze({ ...metadata }),
  defineLayout: (metadata: Record<string, unknown> = {}) => Object.freeze({ ...metadata }),
  normalizePageMetadata,
  normalizeClientModuleArtifact,
  resolveDeclarativeText,
  isDeclarativeValueExpr,
  resolveDataPath,
  evaluateDeclarativeValue,
  buildBlueprintFromSpec,
  definePageBlueprint,
  createDeclarativePage,
  defineAdapterPage,
  createAdapterConsolePage,
  defineCommentReviewPage,
  createCommentReviewPage,
  isConsoleBlueprint,
  pageRoute,
  assertPageLocalName,
  projectBlueprintToImCard,
  projectBlueprintToCliPanel,
});

const PURE_CONSOLE_CONTRACT_EXPORTS = new Proxy(PURE_CONSOLE_CONTRACT_TARGET, {
  get(target, prop, receiver) {
    if (prop === '__esModule') return true;
    if (prop === 'default') return target;
    if (typeof prop === 'symbol' || prop in target) {
      return Reflect.get(target, prop, receiver);
    }
    throw new Error(`Unsupported contract export in pure blueprint: ${String(prop)}`);
  },
});

export class TypeScriptClientBuilder implements ClientModuleLoader {
  readonly #outDir: string;
  readonly #projectRoot: string;
  readonly #publicBase: string;
  /** Console public base for rewritten bare imports (`/esm/…`); defaults to `/`. */
  readonly #consoleBasePath: string;
  readonly #manifestFile: string;
  readonly #cache: ClientArtifactCache | undefined;

  constructor(options: TypeScriptClientBuilderOptions) {
    this.#outDir = resolve(options.outDir);
    this.#projectRoot = resolve(options.projectRoot ?? process.cwd());
    this.#publicBase = `/${trimSlashes(options.publicBase ?? '@zhin/client')}`;
    this.#consoleBasePath = options.consoleBasePath ?? '/';
    this.#manifestFile = resolve(options.manifestFile ?? join(this.#outDir, 'pages.manifest.json'));
    this.#cache = options.cacheDir === undefined ? undefined : new ClientArtifactCache({
      directory: resolve(options.cacheDir),
      projectRoot: this.#projectRoot,
      outDir: this.#outDir,
      settings: [this.#publicBase, this.#consoleBasePath],
    });
  }

  async load<T = unknown>(source: string, request: ClientModuleRequest): Promise<T> {
    const absSource = resolve(source);
    const assetPrefix = `${safe(request.owner)}-${safe(request.localName)}-`;
    const cacheRequest = [String(request.owner), String(request.feature), request.localName];
    const cached = this.#cache?.read(assetPrefix, absSource, cacheRequest);
    if (cached) return cached as T;
    const inputs = new ArtifactInputs();
    const text = await readFile(absSource, 'utf8');
    const { fileName, artifact } = await this.#compile(absSource, text, request, assetPrefix, inputs);
    await this.#cache?.write(assetPrefix, absSource, cacheRequest, { inputs, asset: fileName, artifact });
    return artifact as T;
  }

  async #compile(
    absSource: string,
    text: string,
    request: ClientModuleRequest,
    assetPrefix: string,
    inputs: ArtifactInputs,
  ): Promise<{ readonly fileName: string; readonly artifact: ClientModuleArtifact }> {
    const metadata = await metadataFor(text, absSource, request);

    // Prebuilt static client asset (`<name>.bundle.js`) — zero runtime esbuild,
    // zero Node import() of browser code for heavy interactive plugins (e.g. sandbox).
    if (String(request.feature) === pageFeature) {
      const prebuilt = await tryLoadPrebuiltBundle(absSource, inputs);
      if (prebuilt !== undefined) {
        const code = rewriteBareImportsForBrowser(prebuilt, this.#consoleBasePath, '', sharedModuleRequests(prebuilt, absSource, this.#projectRoot, inputs));
        const hash = contentHash(code);
        const fileName = `${assetPrefix}${hash}.js`;
        const output = join(this.#outDir, fileName);
        await atomicWrite(output, code);
        void pruneStaleClientAssets(this.#outDir, assetPrefix, fileName);
        return {
          fileName,
          artifact: Object.freeze({ module: `${this.#publicBase}/${fileName}`, hash, metadata }) as ClientModuleArtifact,
        };
      }
    }

    const extracted =
      String(request.feature) === pageFeature && !absSource.endsWith('.tsx')
        ? await tryExtractPureBlueprint(text, absSource, inputs)
        : undefined;
    const blueprint = extracted?.blueprint;

    // Pure `.ts` Blueprint pages are synthesized directly from per-module esbuild `transform`
    // output (no bundling, no resident TypeScript compiler — #1250), while `.tsx` or
    // non-blueprint pages use `bundlePageEntry`.
    const bundled = extracted
      ? synthesizePureBlueprintModule(absSource, extracted.modules, request, metadata)
      : await bundlePageEntry(absSource, this.#projectRoot, request, metadata, inputs);
    const code = rewriteBareImportsForBrowser(bundled, this.#consoleBasePath, '', sharedModuleRequests(bundled, absSource, this.#projectRoot, inputs));
    const hash = contentHash(code);
    const fileName = `${assetPrefix}${hash}.js`;
    const output = join(this.#outDir, fileName);
    await atomicWrite(output, code);
    void pruneStaleClientAssets(this.#outDir, assetPrefix, fileName);
    return {
      fileName,
      artifact: Object.freeze({
        module: `${this.#publicBase}/${fileName}`,
        hash,
        metadata,
        ...(blueprint ? { blueprint } : {}),
      }) as ClientModuleArtifact,
    };
  }

  async build(entries: readonly ClientBuildEntry[]): Promise<Readonly<ClientArtifactManifest>> {
    const records: ClientArtifactRecord[] = [];
    for (const entry of [...entries].sort(compareEntry)) {
      const artifact = await this.load<ClientModuleArtifact>(entry.source, entry);
      records.push(Object.freeze({
        ...entry,
        source: manifestSource(this.#projectRoot, entry.source),
        ...artifact,
      }));
    }
    const manifest = Object.freeze({
      protocol: 1 as const,
      entries: Object.freeze(records),
    });
    await atomicWrite(this.#manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  }
}

type PageMeta = {
  readonly title?: string;
  readonly titleI18n?: Readonly<Partial<Record<Locale, string>>>;
  readonly icon?: string;
  readonly group?: string;
  readonly order?: number;
  readonly parent?: string;
  readonly fullWidth?: boolean;
  readonly section?: string;
  readonly keywords?: unknown;
  readonly hideInNav?: boolean;
  readonly requiredPermissions?: readonly string[];
  readonly requiredRoles?: readonly string[];
};

const PURE_BLUEPRINT_CALL_RE =
  /\b(?:definePageBlueprint|createDeclarativePage|defineAdapterPage|createAdapterConsolePage|defineCommentReviewPage|createCommentReviewPage)\s*\(/u;
const FORBIDDEN_BROWSER_IMPORT_RE =
  /from\s+['"](?:react|react-dom|@zhin\.js\/client)(?:\/[^'"]*)?['"]/u;

interface TranspiledBlueprintModule {
  readonly code: string;
  readonly imports: Readonly<Record<string, string>>;
}

interface ExtractedPureBlueprint {
  readonly blueprint: ConsolePageBlueprint | ConsoleAdapterPageBlueprint;
  readonly modules: ReadonlyMap<string, TranspiledBlueprintModule>;
}

async function tryExtractPureBlueprint(
  sourceText: string,
  absSource: string,
  inputs: ArtifactInputs,
): Promise<ExtractedPureBlueprint | undefined> {
  if (!PURE_BLUEPRINT_CALL_RE.test(sourceText) || FORBIDDEN_BROWSER_IMPORT_RE.test(sourceText)) {
    return undefined;
  }
  try {
    const sources = await withEsbuildService(() => transpileBlueprintGraph(
      absSource,
      sourceText,
      (text) => !FORBIDDEN_BROWSER_IMPORT_RE.test(text),
    ));
    for (const file of sources.keys()) inputs.add(file);
    const evaluatedCache = new Map<string, Record<string, unknown>>();
    const modules = new Map<string, TranspiledBlueprintModule>();
    const evalModule = (filePath: string): Record<string, unknown> => {
      const resolved = resolve(filePath);
      const cached = evaluatedCache.get(resolved);
      if (cached) return cached;
      const source = sources.get(resolved);
      if (!source) throw new Error(`Blueprint module was not transpiled: ${resolved}`);
      if (source.code === undefined || FORBIDDEN_BROWSER_IMPORT_RE.test(source.text)) {
        throw new Error(`Browser dependency in ${resolved}`);
      }
      const code = source.code;
      const exportsObj: Record<string, unknown> = {};
      const importMap: Record<string, string> = {};
      evaluatedCache.set(resolved, exportsObj);
      const localRequire = (specifier: string): unknown => {
        if (
          specifier === '@zhin.js/console/plugin' ||
          specifier === '@zhin.js/page' ||
          specifier === 'zhin.js/page'
        ) {
          importMap[specifier] = '@zhin.js/console/plugin';
          return PURE_CONSOLE_CONTRACT_EXPORTS;
        }
        const target = resolveBlueprintRelativeImport(resolved, specifier);
        if (target) {
          importMap[specifier] = target;
          return evalModule(target);
        }
        throw new Error(`Unsupported import in pure blueprint page: ${specifier}`);
      };
      const fn = new Function('exports', 'require', code);
      fn(exportsObj, localRequire);
      modules.set(resolved, {
        code,
        imports: Object.freeze({ ...importMap }),
      });
      return exportsObj;
    };

    const modExports = evalModule(absSource);
    const defaultExport = modExports.default;
    const rawBp =
      typeof defaultExport === 'function'
        ? (defaultExport as () => unknown)()
        : defaultExport;
    if (!isConsoleBlueprint(rawBp)) {
      return undefined;
    }
    const cleanBp = JSON.parse(JSON.stringify(rawBp)) as Record<string, unknown>;
    return {
      blueprint: Object.freeze(cleanBp) as unknown as ConsolePageBlueprint | ConsoleAdapterPageBlueprint,
      modules,
    };
  } catch {
    return undefined;
  }
}

function synthesizePureBlueprintModule(
  absSource: string,
  modules: ReadonlyMap<string, TranspiledBlueprintModule>,
  request: ClientModuleRequest,
  metadata: unknown,
): string {
  const meta = (metadata && typeof metadata === 'object' ? metadata : {}) as PageMeta;
  const route = safePageRoute(request.owner, request.localName);
  const title = meta.title ?? request.localName;
  const icon = meta.icon;
  const hideInNav = meta.hideInNav === true;
  const cjsContractStub = CONSOLE_CONTRACT_STUB.replace(
    /^export function (\w+)/gmu,
    'function $1',
  ) + '\nObject.assign(exports, { definePage, defineLayout, normalizePageMetadata, normalizeClientModuleArtifact, resolveDeclarativeText, isDeclarativeValueExpr, resolveDataPath, evaluateDeclarativeValue, isConsoleBlueprint, buildBlueprintFromSpec, definePageBlueprint, createDeclarativePage, defineAdapterPage, createAdapterConsolePage, defineCommentReviewPage, createCommentReviewPage });';

  const moduleEntries = [...modules.entries()].map(([id, mod]) => {
    return `${JSON.stringify(id)}: { imports: ${JSON.stringify(mod.imports)}, fn(exports, require) {\n${mod.code}\n} }`;
  });

  const registerBody = buildRegisterFunctionBody({
    owner: request.owner,
    route,
    title,
    titleI18n: meta.titleI18n,
    icon,
    group: meta.group,
    order: meta.order,
    parent: meta.parent,
    fullWidth: meta.fullWidth,
    section: meta.section,
    keywords: meta.keywords,
    hideInNav,
    localName: request.localName,
    requiredPermissions: meta.requiredPermissions,
    requiredRoles: meta.requiredRoles,
  });

  return [
    '// Pure Server-Driven Blueprint (unbundled synthesized module)',
    'const __zhin_contract__ = (() => {',
    '  const exports = {};',
    cjsContractStub,
    '  return exports;',
    '})();',
    `const __zhin_modules__ = {\n${moduleEntries.join(',\n')}\n};`,
    'const __zhin_cache__ = {};',
    'function __zhin_require__(id) {',
    '  if (id === "@zhin.js/console/plugin" || id === "@zhin.js/page" || id === "zhin.js/page") {',
    '    return __zhin_contract__;',
    '  }',
    '  if (__zhin_cache__[id]) return __zhin_cache__[id];',
    '  const mod = __zhin_modules__[id];',
    '  if (!mod) throw new Error("Unknown blueprint module: " + id);',
    '  const exports = {};',
    '  __zhin_cache__[id] = exports;',
    '  mod.fn(exports, (spec) => __zhin_require__(mod.imports[spec] ?? spec));',
    '  return exports;',
    '}',
    `const pageNs = __zhin_require__(${JSON.stringify(resolve(absSource))});`,
    'const Page = pageNs.default;',
    'export default Page;',
    'export const meta = pageNs.meta;',
    'export const blueprint = pageNs.blueprint ?? (typeof Page === "function" ? Page() : Page);',
    registerBody,
  ].join('\n');
}

async function tryLoadPrebuiltBundle(absSource: string, inputs: ArtifactInputs): Promise<string | undefined> {
  const dir = dirname(absSource);
  const stem = basename(absSource, extname(absSource));
  const candidates = [
    join(dir, `${stem}.bundle.js`),
    join(dir, 'index.bundle.js'),
  ];
  for (const candidate of candidates) inputs.add(candidate);
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return readFile(candidate, 'utf8');
    }
  }
  return undefined;
}

let activeEsbuildCalls = 0;
let stopEsbuildTimer: ReturnType<typeof setTimeout> | undefined;
let esbuildModulePromise: Promise<typeof import('esbuild')> | undefined;

function loadEsbuild(): Promise<typeof import('esbuild')> {
  return (esbuildModulePromise ??= import('esbuild'));
}

async function pruneStaleClientAssets(outDir: string, prefix: string, keepFileName: string): Promise<void> {
  try {
    const entries = await readdir(outDir);
    const hashSuffix = /^[0-9a-f]{16}\.js$/u;
    await Promise.all(
      entries
        .filter((name) => name !== keepFileName && name.startsWith(prefix) && hashSuffix.test(name.slice(prefix.length)))
        .map((name) => unlink(join(outDir, name)).catch(() => undefined)),
    );
  } catch {
    // Best-effort cleanup of superseded hashed artifacts.
  }
}

async function runEsbuild(options: BuildOptions & { write: false }): Promise<BuildResult<{ write: false }>> {
  const { build: esbuild } = await loadEsbuild();
  return withEsbuildService(() => esbuild(options));
}

/** Runs esbuild work on the shared service and stops the service once it has been idle briefly. */
async function withEsbuildService<T>(run: () => Promise<T>): Promise<T> {
  const { stop: stopEsbuild } = await loadEsbuild();
  activeEsbuildCalls += 1;
  if (stopEsbuildTimer) {
    clearTimeout(stopEsbuildTimer);
    stopEsbuildTimer = undefined;
  }
  try {
    return await run();
  } finally {
    activeEsbuildCalls -= 1;
    if (activeEsbuildCalls === 0) {
      stopEsbuildTimer = setTimeout(() => {
        stopEsbuildTimer = undefined;
        if (activeEsbuildCalls === 0) {
          void Promise.resolve(stopEsbuild()).catch(() => undefined);
        }
      }, 100);
      stopEsbuildTimer.unref?.();
    }
  }
}

async function bundlePageEntry(
  absSource: string,
  projectRoot: string,
  request: ClientModuleRequest,
  metadata: unknown,
  inputs: ArtifactInputs,
): Promise<string> {
  // Layout modules stay bare components (no Console shell register contract).
  if (String(request.feature) === layoutFeature) {
    return bundleSource(absSource, projectRoot, inputs);
  }
  const meta = (metadata && typeof metadata === 'object' ? metadata : {}) as PageMeta;
  const route = safePageRoute(request.owner, request.localName);
  const title = meta.title ?? request.localName;
  const icon = meta.icon;
  const hideInNav = meta.hideInNav === true;
  const wrapperSource = buildPageRegisterWrapper(absSource, {
    owner: request.owner,
    route,
    title,
    titleI18n: meta.titleI18n,
    icon,
    group: meta.group,
    order: meta.order,
    parent: meta.parent,
    fullWidth: meta.fullWidth,
    section: meta.section,
    keywords: meta.keywords,
    hideInNav,
    localName: request.localName,
    requiredPermissions: meta.requiredPermissions,
    requiredRoles: meta.requiredRoles,
  });
  const wrapperName = `${request.localName}.register.tsx`;
  const result = await runEsbuild({
    stdin: {
      contents: wrapperSource,
      resolveDir: dirname(absSource),
      sourcefile: wrapperName,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    sourcemap: false,
    logLevel: 'silent',
    absWorkingDir: projectRoot,
    nodePaths: [
      join(dirname(absSource), 'node_modules'),
      join(projectRoot, 'node_modules'),
    ],
    external: BROWSER_EXTERNALS,
    plugins: [consoleContractStubPlugin(), consoleUiSubpathPlugin()],
  });
  addBundleInputs(result, projectRoot, inputs, wrapperName);
  const file = result.outputFiles?.[0];
  if (!file) throw new Error(`esbuild produced no output for ${absSource}`);
  return file.text;
}

/** Real files of a bundle; modules of the builder's own plugins are covered by its fingerprint. */
function addBundleInputs(result: BuildResult, projectRoot: string, inputs: ArtifactInputs, wrapperName?: string): void {
  // esbuild names inputs relative to the real path of its working directory.
  const base = realpathSync(projectRoot);
  for (const path of Object.keys(result.metafile?.inputs ?? {})) {
    if (/^(?:zhin-[\w-]+:|\(disabled\):|<)/u.test(path)) continue;
    const literal = resolve(base, path);
    // `import './a.js?raw'` is listed with its suffix.
    const file = existsSync(literal) ? literal : literal.replace(/[?#].*$/u, '');
    // The generated entry has a name next to the page but is never written.
    if (basename(file) === wrapperName && !existsSync(file)) continue;
    inputs.addExisting(file);
  }
}

async function bundleSource(absSource: string, projectRoot: string, inputs: ArtifactInputs): Promise<string> {
  const result = await runEsbuild({
    entryPoints: [absSource],
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    sourcemap: false,
    logLevel: 'silent',
    absWorkingDir: projectRoot,
    nodePaths: [
      join(dirname(absSource), 'node_modules'),
      join(projectRoot, 'node_modules'),
    ],
    external: BROWSER_EXTERNALS,
    plugins: [consoleContractStubPlugin(), consoleUiSubpathPlugin()],
  });
  addBundleInputs(result, projectRoot, inputs);
  const file = result.outputFiles?.[0];
  if (!file) throw new Error(`esbuild produced no output for ${absSource}`);
  return file.text;
}

/**
 * Wrap a convention page (default export component + optional meta) into the
 * Remote Console entry contract: `export function register(api)`.
 */
export function buildPageRegisterWrapper(
  absSource: string,
  options: {
    readonly owner?: string;
    readonly route: string;
    readonly title: string;
    readonly titleI18n?: Readonly<Partial<Record<Locale, string>>>;
    readonly icon?: string;
    readonly group?: string;
    readonly order?: number;
    readonly parent?: string;
    readonly fullWidth?: boolean;
    readonly section?: string;
    readonly keywords?: unknown;
    readonly hideInNav: boolean;
    readonly localName: string;
    readonly requiredPermissions?: readonly string[];
    readonly requiredRoles?: readonly string[];
  },
): string {
  // abs path import so esbuild resolves the real page regardless of stdin dir.
  const pageImport = JSON.stringify(absSource);
  return `
import Page, * as pageNs from ${pageImport};
export { default } from ${pageImport};
export const meta = pageNs.meta;
${buildRegisterFunctionBody(options)}
`;
}

function buildRegisterFunctionBody(options: {
  readonly owner?: string;
  readonly route: string;
  readonly title: string;
  readonly titleI18n?: Readonly<Partial<Record<Locale, string>>>;
  readonly icon?: string;
  readonly group?: string;
  readonly order?: number;
  readonly parent?: string;
  readonly fullWidth?: boolean;
  readonly section?: string;
  readonly keywords?: unknown;
  readonly hideInNav: boolean;
  readonly localName: string;
  readonly requiredPermissions?: readonly string[];
  readonly requiredRoles?: readonly string[];
}): string {
  const owner = JSON.stringify(options.owner ?? rootPluginId());
  const route = JSON.stringify(options.route);
  const title = JSON.stringify(options.title);
  const titleI18n = options.titleI18n === undefined ? 'undefined' : JSON.stringify(options.titleI18n);
  const icon = options.icon === undefined ? 'undefined' : JSON.stringify(options.icon);
  const group = options.group === undefined ? 'undefined' : JSON.stringify(options.group);
  const order = options.order === undefined ? 'undefined' : JSON.stringify(options.order);
  const parent = options.parent === undefined ? 'undefined' : JSON.stringify(options.parent);
  const fullWidth = options.fullWidth === undefined ? 'undefined' : JSON.stringify(options.fullWidth);
  const section = options.section === undefined ? 'undefined' : JSON.stringify(options.section);
  const keywords = options.keywords === undefined ? 'undefined' : JSON.stringify(options.keywords);
  const hideInNav = options.hideInNav ? 'true' : 'false';
  const toolId = JSON.stringify(options.localName);
  const requiredPermissions = options.requiredPermissions === undefined ? 'undefined' : JSON.stringify(options.requiredPermissions);
  const requiredRoles = options.requiredRoles === undefined ? 'undefined' : JSON.stringify(options.requiredRoles);
  return `
const _owner = ${owner};
const _route = ${route};
const _localName = ${toolId};
if (typeof globalThis !== 'undefined') {
  globalThis.__ZHIN_ACTIVE_PLUGIN_ID__ = _owner;
  const _owners = globalThis.__ZHIN_PAGE_OWNERS__ ?? (globalThis.__ZHIN_PAGE_OWNERS__ = {});
  _owners[_route] = _owner;
}

export function register(api) {
  const Component = Page?.default ?? Page;
  if (typeof Component !== 'function' && (typeof Component !== 'object' || Component == null)) {
    throw new Error('Page module default export is not a React component');
  }
  function _renderBlueprint(bp, props) {
    if (typeof globalThis !== 'undefined') {
      if (bp?.kind === 'zhin.console.adapter-page' && typeof globalThis.__ZHIN_RENDER_ADAPTER_PAGE__ === 'function') {
        return globalThis.__ZHIN_RENDER_ADAPTER_PAGE__(bp, props);
      }
      if (bp?.kind === 'zhin.console.page-blueprint' && typeof globalThis.__ZHIN_RENDER_BLUEPRINT__ === 'function') {
        return globalThis.__ZHIN_RENDER_BLUEPRINT__(bp, props);
      }
    }
    const h = api.React.createElement;
    if (bp?.kind === 'zhin.console.adapter-page') {
      const adapterKey = String(bp.adapterKey ?? '');
      return h('div', { className: 'p-6 max-w-4xl mx-auto flex flex-col gap-6', 'data-adapter-key': adapterKey },
        h('div', { className: 'flex flex-col gap-1' },
          h('h1', { className: 'text-2xl font-bold' }, String(bp.title ?? (adapterKey || 'Adapter'))),
          (bp.subtitle ?? bp.description) ? h('p', { className: 'text-sm text-muted-foreground' }, String(bp.subtitle ?? bp.description)) : null,
        ),
        h('section', { className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
          h('h2', { className: 'text-base font-semibold mb-2' }, 'Adapter Overview'),
          h('p', { className: 'text-sm text-muted-foreground' }, 'Adapter: ' + adapterKey),
        ),
      );
    }
    const sections = Array.isArray(bp.sections) ? bp.sections : [];
    return h('div', { className: 'p-6 max-w-4xl mx-auto flex flex-col gap-6' },
      h('div', { className: 'flex flex-col gap-1' },
        h('h1', { className: 'text-2xl font-bold' }, String(bp.title ?? '')),
        (bp.subtitle ?? bp.description) ? h('p', { className: 'text-sm text-muted-foreground' }, String(bp.subtitle ?? bp.description)) : null,
      ),
      ...sections.map((sec, idx) => {
        const key = sec?.id ?? String(idx);
        const secTitle = sec?.title ? h('h2', { className: 'text-base font-semibold mb-2' }, String(sec.title)) : null;
        const items = Array.isArray(sec?.items) ? sec.items : [];
        const actions = Array.isArray(sec?.actions) ? sec.actions : items;
        if (sec?.kind === 'stats' || sec?.type === 'stats') {
          return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
            secTitle,
            h('div', { className: 'grid gap-3', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' } },
              ...items.map((item, i) => h('div', { key: item?.key ?? String(i), className: 'p-3 rounded border bg-muted flex flex-col gap-1' },
                h('span', { className: 'text-xs text-muted-foreground' }, String(item?.label ?? item?.key ?? '')),
                h('strong', { className: 'text-lg font-semibold' }, String(item?.value ?? '—') + String(item?.suffix ?? '')),
              )),
            ),
          );
        }
        if (sec?.kind === 'table' || sec?.type === 'table') {
          const cols = Array.isArray(sec?.columns) ? sec.columns : [];
          const rows = Array.isArray(sec?.rows) ? sec.rows : items;
          return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
            secTitle,
            rows.length === 0
              ? h('p', { className: 'text-sm text-muted-foreground' }, String(sec?.emptyText ?? 'No data'))
              : h('table', { className: 'w-full text-sm text-left' },
                  cols.length > 0 ? h('thead', null,
                    h('tr', null, ...cols.map((col, ci) => h('th', { key: col?.key ?? String(ci), className: 'py-2 px-3 border-b font-medium' }, String(col?.label ?? col?.key ?? '')))),
                  ) : null,
                  h('tbody', null,
                    ...rows.map((row, ri) => h('tr', { key: String(row?.[sec?.rowKey ?? 'id'] ?? ri) },
                      ...(cols.length > 0
                        ? cols.map((col, ci) => h('td', { key: col?.key ?? String(ci), className: 'py-2 px-3 border-b' }, String(row?.[col?.key] ?? '—')))
                        : Object.entries(row ?? {}).map(([rk, rv]) => h('td', { key: rk, className: 'py-2 px-3 border-b' }, String(rv ?? '—')))),
                    )),
                  ),
                ),
          );
        }
        if (sec?.kind === 'entries' || sec?.type === 'entries') {
          const entryItems = Array.isArray(sec?.entries) ? sec.entries : items;
          return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
            secTitle,
            h('dl', { className: 'grid grid-cols-2 gap-2 text-sm' },
              ...entryItems.map((entry, ei) => h('div', { key: entry?.key ?? entry?.label ?? String(ei), className: 'contents' },
                h('dt', { className: 'text-muted-foreground' }, String(entry?.label ?? entry?.key ?? '')),
                h('dd', { className: 'font-medium m-0' }, entry?.value !== undefined && entry?.value !== null && entry?.value !== '' ? String(entry.value) : '—'),
              )),
            ),
          );
        }
        if (sec?.kind === 'actions' || sec?.type === 'actions') {
          return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
            secTitle,
            h('div', { className: 'flex flex-wrap gap-2' },
              ...actions.map((act, i) => h('button', {
                key: act?.action ?? act?.name ?? String(i),
                type: 'button',
                className: 'px-3 py-1 rounded border bg-secondary text-sm font-medium cursor-pointer',
                'data-action': String(act?.action ?? act?.name ?? ''),
              }, String(act?.label ?? act?.action ?? 'Action'))),
            ),
          );
        }
        if (sec?.kind === 'markdown' || sec?.type === 'markdown') {
          return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' },
            secTitle,
            h('pre', { className: 'whitespace-pre-wrap text-sm font-mono m-0' }, String(sec?.content ?? '')),
          );
        }
        return h('section', { key, className: 'p-4 rounded-lg border bg-card flex flex-col gap-2' }, secTitle);
      }),
    );
  }
  if (typeof globalThis !== 'undefined') {
    const _owners = globalThis.__ZHIN_PAGE_OWNERS__ ?? (globalThis.__ZHIN_PAGE_OWNERS__ = {});
    _owners[_route] = _owner;
  }
  const m = pageNs.meta && typeof pageNs.meta === 'object' ? pageNs.meta : {};
  const route = _route;
  const name = typeof m.title === 'string' && m.title ? m.title : ${title};
  const icon = m.icon ?? ${icon};
  const group = m.group ?? ${group};
  const order = typeof m.order === 'number' ? m.order : ${order};
  const parent = m.parent ?? ${parent};
  const fullWidth = typeof m.fullWidth === 'boolean' ? m.fullWidth : ${fullWidth};
  const section = typeof m.section === 'string' ? m.section : ${section};
  const keywords = m.keywords !== undefined && m.keywords !== null && typeof m.keywords === 'object' ? m.keywords : ${keywords};
  const titleI18n = m.titleI18n ?? Component?.titleI18n ?? ${titleI18n};
  const requiredPermissions = Array.isArray(m.requiredPermissions) ? m.requiredPermissions : ${requiredPermissions};
  const requiredRoles = Array.isArray(m.requiredRoles) ? m.requiredRoles : ${requiredRoles};
  const pageProps = {
    pluginId: _owner,
    owner: _owner,
    localName: _localName,
    route,
    title: name,
  };
  const isBlueprint = (v) => Boolean(v && typeof v === 'object' && (v.kind === 'zhin.console.page-blueprint' || v.kind === 'zhin.console.adapter-page'));
  const WrappedComponent = typeof Component === 'function'
    ? function ZhinPageAdapter(props) {
        if (typeof globalThis !== 'undefined') {
          globalThis.__ZHIN_ACTIVE_PLUGIN_ID__ = _owner;
          globalThis.__ZHIN_ALLOW_RAW_BLUEPRINT__ = true;
        }
        try {
          if (Component.prototype && Component.prototype.isReactComponent) {
            return api.React.createElement(Component, props);
          }
          const out = Component(props);
          if (isBlueprint(out)) {
            return _renderBlueprint(out, props);
          }
          return out;
        } finally {
          if (typeof globalThis !== 'undefined') delete globalThis.__ZHIN_ALLOW_RAW_BLUEPRINT__;
        }
      }
    : (isBlueprint(Component)
        ? function ZhinBlueprintPage(props) {
            if (typeof globalThis !== 'undefined') globalThis.__ZHIN_ACTIVE_PLUGIN_ID__ = _owner;
            return _renderBlueprint(Component, props);
          }
        : Component);
  const element = api.React.createElement(WrappedComponent, pageProps);
  api.addRoute({
    path: route,
    name,
    element,
    ...(parent !== undefined ? { parent } : {}),
    ...(icon != null ? { icon } : {}),
    ...(requiredPermissions !== undefined ? { requiredPermissions } : {}),
    ...(requiredRoles !== undefined ? { requiredRoles } : {}),
    meta: {
      hideInMenu: m.hideInNav === true || ${hideInNav},
      ...(titleI18n === undefined ? {} : { titleI18n }),
      ...(group !== undefined ? { group } : {}),
      ...(order !== undefined ? { order } : {}),
      ...(fullWidth !== undefined ? { fullWidth } : {}),
      ...(section !== undefined ? { section } : {}),
      ...(keywords !== undefined ? { keywords } : {}),
    },
  });
  if (typeof api.addTool === 'function') {
    api.addTool({
      id: _localName,
      name,
      path: route,
      ...(parent !== undefined ? { parent } : {}),
      ...(icon != null ? { icon } : {}),
    });
  }
}
`;
}

/** Safe pageRoute — adversarial/invalid localName falls back to a sanitized path. */
function safePageRoute(owner: string, localName: string): string {
  try {
    return pageRoute(owner, rootPluginId(), localName);
  } catch {
    const slug = safe(localName) || 'page';
    return `/p-${slug}`;
  }
}

function consoleContractStubPlugin(): EsbuildPlugin {
  return {
    name: 'zhin-console-contract-stub',
    setup(build) {
      build.onResolve({ filter: /^(?:@zhin\.js\/console\/plugin|@zhin\.js\/page|zhin\.js\/page)$/ }, () => ({
        path: 'zhin-console-contract-stub',
        namespace: 'zhin-virtual',
      }));
      build.onLoad({ filter: /.*/, namespace: 'zhin-virtual' }, () => ({
        contents: CONSOLE_CONTRACT_STUB,
        loader: 'js',
      }));
    },
  };
}

/**
 * `@zhin.js/ui` is a Console singleton: its subpath `cn` is folded into the root import
 * (rewritten to the Host proxy), and its stylesheets become empty modules because the Console
 * already loads them.
 */
function consoleUiSubpathPlugin(): EsbuildPlugin {
  return {
    name: 'zhin-console-ui-subpaths',
    setup(build) {
      build.onResolve({ filter: /^@zhin\.js\/ui\/.+/ }, (args) => {
        if (/\.css$/u.test(args.path)) return { path: args.path, namespace: 'zhin-console-ui-css' };
        if (args.path === `${CONSOLE_UI_MODULE}/cn`) return { path: CONSOLE_UI_MODULE, external: true };
        return undefined;
      });
      build.onLoad({ filter: /.*/, namespace: 'zhin-console-ui-css' }, () => ({ contents: '', loader: 'js' }));
    },
  };
}

function resolveFrom(file: string, specifier: string): string | undefined {
  try {
    return createRequire(file).resolve(specifier);
  } catch {
    return undefined;
  }
}

/** Peer range, consumer and named imports of every versioned shared module the bundle imports. */
function sharedModuleRequests(code: string, absSource: string, projectRoot: string, inputs: ArtifactInputs): RewriteBareImportsOptions {
  const sharedModules: Record<string, SharedModuleRequest> = {};
  for (const moduleId of VERSIONED_SHARED_MODULES) {
    if (!code.includes(`"${moduleId}"`) && !code.includes(`'${moduleId}'`)) continue;
    // `workspace:^` ranges take the version of the linked package, which no lock file records.
    // `exports.json` shapes the shared module the page loads under this build's version tag.
    for (const name of ['package.json', 'exports.json']) {
      const file = resolveFrom(absSource, `${moduleId}/${name}`);
      if (file) inputs.add(file);
    }
    const { range, consumer } = peerRangeForPage(absSource, moduleId, projectRoot);
    const imports = importedNames(code, moduleId);
    sharedModules[moduleId] = {
      ...(range ? { range } : {}),
      ...(consumer ? { consumer } : {}),
      ...(imports.length > 0 ? { imports } : {}),
    };
  }
  return { sharedModules };
}

function manifestSource(root: string, source: string): string {
  const result = relative(root, resolve(source));
  if (!result || result === '..' || result.startsWith(`..${sep}`)) {
    throw new Error(`Client source is outside project Root: ${source}`);
  }
  return result.split(sep).join('/');
}

/** Parsed off the main thread so the TypeScript compiler does not stay resident (#1250). */
async function metadataFor(source: string, fileName: string, request: ClientModuleRequest): Promise<unknown> {
  if (request.feature === pageFeature) return readClientMetadata('page', source, fileName);
  if (request.feature === layoutFeature) return readClientMetadata('layout', source, fileName);
  throw new Error(`Unsupported client Feature: ${request.feature}`);
}

function contentHash(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 16);
}

function safe(value: string): string {
  const result = trimDashes(value.replace(/[^a-z0-9-]+/giu, '-')).toLowerCase();
  return result || 'root';
}

/** 线性裁剪首尾 `/`（等价于 /^\/+|\/+$/gu，无回溯 — js/polynomial-redos）。 */
function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '/') start += 1;
  while (end > start && value[end - 1] === '/') end -= 1;
  return value.slice(start, end);
}

/** 线性裁剪首尾 `-`（等价于 /^-+|-+$/gu，无回溯 — js/polynomial-redos）。 */
function trimDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '-') start += 1;
  while (end > start && value[end - 1] === '-') end -= 1;
  return value.slice(start, end);
}

function compareEntry(left: ClientBuildEntry, right: ClientBuildEntry): number {
  return left.owner.localeCompare(right.owner)
    || String(left.feature).localeCompare(String(right.feature))
    || left.localName.localeCompare(right.localName)
    || left.source.localeCompare(right.source);
}

async function atomicWrite(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  await writeFile(temporary, content);
  await rename(temporary, path);
}
