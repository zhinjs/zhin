/**
 * `zhin ai account …` — Host model accounts (#1250): list them, add / re-point ones that read a Host environment variable, test one.
 * `zhin ai purposes revert ambient-judge` — undo the ADR 0066 interjection judge migration (before a downgrade).
 *
 * Runs only over the project's gateway control socket (`.zhin/gateway.sock`) as the local owner:
 * the instance accepts these requests from no Console session. The CLI sends variable names, never
 * values, and does not import any IM layer (ADR 0054): it calls the running instance's routes.
 */
import { Command } from 'commander';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { environmentReferencesIn, parseEnvUri } from '@zhin.js/kernel';
import { atomicWriteFile, createConfigDocument } from '@zhin.js/runtime';
import { findConfigFile } from '@zhin.js/gateway/project';
import { withDependencyTransactionLock } from '@zhin.js/http';
import { hostGet, hostPost, loadHostHttpConfig, type HostFetchResult, type HostHttpConfig } from '../utils/host-http.js';
import { normalizedTrigger, pendingAmbientTriggerKeys, retiredAmbientTriggerValues, type AmbientJudgeView } from '../utils/ambient-judge-check.js';
import { migrateProjectAiConfig } from '../libs/ai-config-migrate.js';
import { createUsageCommand } from './usage.js';
import { createTraceCommand } from './trace.js';

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export interface AiOutput {
  log(line: string): void;
  error(line: string): void;
}
const processOutput: AiOutput = { log: line => console.log(line), error: line => console.error(line) };

/** Local-socket client without any Console token: the gateway runs the request as the local owner. */
export async function localInstanceClient(root: string): Promise<HostHttpConfig | undefined> {
  const config = await loadHostHttpConfig(root).catch(() => null);
  // Never send ZHIN_CONSOLE_TOKEN here: these routes accept only the local socket principal.
  return config?.fetch ? { baseUrl: `${config.baseUrl}/agent/inference`, token: '', fetch: config.fetch } : undefined;
}

interface ProbeView {
  readonly status: 'ok' | 'failed';
  readonly kind?: string;
  readonly code?: string;
  readonly httpStatus?: number;
  readonly durationMs: number;
}

/** One line for a connectivity test result (outcome class only). */
export function describeProbe(result: ProbeView): string {
  if (result.status === 'ok') return `连接测试成功（${result.durationMs}ms）`;
  const status = result.httpStatus ? ` HTTP ${result.httpStatus}` : '';
  const code = result.code ? ` ${result.code}` : '';
  return `连接测试失败：${result.kind ?? 'unknown'}${status}${code}（${result.durationMs}ms）`;
}

function fail(output: AiOutput, result: HostFetchResult<unknown>): void {
  output.error(result.error ?? `请求失败（HTTP ${result.status}）`);
  process.exitCode = 1;
}

/** One model account as `zhin ai account list` shows it: names of referenced variables, never values. */
export interface AccountListRow {
  readonly id: string;
  readonly name?: string;
  readonly serviceId: string;
  readonly service?: string;
  readonly method: string;
  readonly env: readonly string[];
  readonly status: string;
}

interface ScopedPurposeSlice {
  readonly chat?: string;
  readonly chatFallbacks?: readonly string[];
  readonly perception?: { readonly profile: string; readonly fallbacks?: readonly string[] };
}

interface AmbientPurposeSlice {
  readonly profile?: string;
  readonly fallbacks?: readonly string[];
  readonly compare?: string;
  readonly minConfidence?: number;
  readonly mode?: 'active' | 'shadow';
}

interface DecisionPurposeSlice {
  readonly profile?: string;
  readonly mode?: string;
  readonly minConfidence?: number;
}

interface PurposesViewSlice {
  readonly defaults?: ScopedPurposeSlice & {
    readonly summary?: string;
    readonly summaryFallbacks?: readonly string[];
    readonly image?: string;
    readonly ambient?: string;
    readonly ambientFallbacks?: readonly string[];
  };
  readonly ambient?: AmbientPurposeSlice;
  readonly decisions?: Readonly<Record<string, DecisionPurposeSlice | undefined>>;
  readonly agents?: Readonly<Record<string, string>>;
  readonly agentFallbacks?: Readonly<Record<string, readonly string[]>>;
  readonly adapters?: Readonly<Record<string, ScopedPurposeSlice>>;
  readonly endpoints?: Readonly<Record<string, ScopedPurposeSlice>>;
  readonly scenes?: Readonly<Record<string, Pick<ScopedPurposeSlice, 'chat' | 'chatFallbacks'>>>;
}

interface InferenceViewSlice {
  readonly services?: Readonly<Record<string, { readonly label?: string }>>;
  readonly accounts?: Readonly<Record<string, { readonly id: string; readonly label?: string; readonly serviceId: string;
    readonly authentication?: { readonly method?: string; readonly source?: string } }>>;
  readonly profiles?: Readonly<Record<string, { readonly id: string; readonly label?: string; readonly accountId: string; readonly model: string }>>;
  readonly statuses?: Readonly<Record<string, { readonly status?: string; readonly environment?: 'present' | 'missing' }>>;
  readonly purposes?: PurposesViewSlice;
}

/** One active model-purpose binding as `zhin ai purposes [list]` shows it. */
export interface PurposeListRow {
  readonly purpose: string;
  readonly label: string;
  readonly profileId?: string;
  readonly model?: string;
  readonly fallbacks: readonly string[];
  readonly fallbackProfileIds?: readonly string[];
  readonly note?: string;
}

/** Variable names an `env://NAME` source or the `${NAME}` / `${NAME:-…}` references in an expression read. */
function referencedVariables(source: string | undefined): string[] {
  if (!source) return [];
  const direct = parseEnvUri(source);
  if (direct) return [direct];
  return [...new Set(environmentReferencesIn(source).map(reference => reference.variable))];
}

const STATUS_TEXT: Readonly<Record<string, string>> = Object.freeze({
  ready: '可用', authenticated: '可用', 'exchange-pending': '登录中', 'not-authorized': '未授权',
  disconnected: '已断开', reauthorize: '需重新授权', uncertain: '状态未知',
});

/** Rows of the instance's model-management view, sorted by id. */
export function accountRows(view: InferenceViewSlice): AccountListRow[] {
  return Object.values(view.accounts ?? {}).map((account): AccountListRow => {
    const status = view.statuses?.[account.id];
    const service = view.services?.[account.serviceId];
    return {
      id: account.id,
      ...(account.label ? { name: account.label } : {}),
      serviceId: account.serviceId,
      ...(service?.label ? { service: service.label } : {}),
      method: account.authentication?.method ?? 'unknown',
      env: referencedVariables(account.authentication?.source),
      status: status?.status === 'not-authorized' && status.environment
        ? `environment-${status.environment}` : status?.status ?? 'unknown',
    };
  }).sort((left, right) => left.id.localeCompare(right.id));
}

function statusText(status: string): string {
  if (status === 'environment-present') return '待激活（环境变量已设置，首次调用或 zhin ai account test 时激活）';
  if (status === 'environment-missing') return '⚠ 环境变量未设置';
  return STATUS_TEXT[status] ?? status;
}

export async function runAccountList(input: Readonly<{ client: HostHttpConfig; json?: boolean; output?: AiOutput }>): Promise<boolean> {
  const output = input.output ?? processOutput;
  // The view is the management root itself (`GET {base}/agent/inference`).
  const root = { ...input.client, baseUrl: input.client.baseUrl.replace(/\/agent\/inference$/u, '') };
  const viewed = await hostGet<InferenceViewSlice>(root, '/agent/inference');
  if (!viewed.ok || !viewed.data) { fail(output, viewed); return false; }
  const rows = accountRows(viewed.data);
  if (input.json) { output.log(JSON.stringify(rows, null, 2)); return true; }
  if (!rows.length) {
    output.log('还没有 Host 模型账号。使用 zhin ai account add 添加，或在 Console「模型」中添加。');
    return true;
  }
  for (const row of rows) {
    output.log(`${row.id}${row.name ? `  ${row.name}` : ''}`);
    output.log(`  服务：${row.service ? `${row.service}（${row.serviceId}）` : row.serviceId}`);
    output.log(`  认证：${row.method}${row.env.length ? `，读取环境变量 ${row.env.join(', ')}` : ''}`);
    output.log(`  状态：${statusText(row.status)}`);
  }
  return true;
}

function resolveProfileDisplay(view: InferenceViewSlice, profileId: string): string {
  const profile = view.profiles?.[profileId];
  if (!profile) return profileId;
  const account = view.accounts?.[profile.accountId];
  const service = account ? view.services?.[account.serviceId] : undefined;
  const serviceLabel = service?.label?.trim();
  return serviceLabel ? `${serviceLabel} · ${profile.model}` : profile.model;
}

/** Flattens the instance's `purposes` policy into human-readable rows. */
export function purposeRows(view: InferenceViewSlice): PurposeListRow[] {
  const purposes = view.purposes;
  if (!purposes) return [];
  const rows: PurposeListRow[] = [];
  const push = (
    purpose: string,
    label: string,
    profileId: string | undefined,
    fallbackIds: readonly string[] | undefined,
    note?: string,
  ): void => {
    const cleanFallbacks = (fallbackIds ?? []).filter(Boolean);
    rows.push({
      purpose,
      label,
      ...(profileId ? { profileId, model: resolveProfileDisplay(view, profileId) } : {}),
      fallbacks: cleanFallbacks.map(id => resolveProfileDisplay(view, id)),
      ...(cleanFallbacks.length ? { fallbackProfileIds: cleanFallbacks } : {}),
      ...(note ? { note } : {}),
    });
  };

  const defaults = purposes.defaults;
  if (defaults?.chat || defaults?.chatFallbacks?.length) {
    push('defaults.chat', '默认聊天', defaults.chat, defaults.chatFallbacks);
  }
  if (defaults?.summary || defaults?.summaryFallbacks?.length) {
    push('defaults.summary', '摘要', defaults.summary, defaults.summaryFallbacks);
  }
  if (defaults?.perception?.profile || defaults?.perception?.fallbacks?.length) {
    push('defaults.perception', '识图', defaults.perception.profile, defaults.perception.fallbacks);
  }
  if (defaults?.image) {
    push('defaults.image', '生图', defaults.image, undefined);
  }
  if (purposes.ambient) {
    const notes: string[] = [];
    if (purposes.ambient.mode) notes.push(`模式 ${purposes.ambient.mode}`);
    if (purposes.ambient.minConfidence !== undefined) notes.push(`门槛 ${purposes.ambient.minConfidence}`);
    if (!purposes.ambient.profile) notes.push('跟随默认聊天');
    if (purposes.ambient.compare) notes.push(`对照 ${resolveProfileDisplay(view, purposes.ambient.compare)}`);
    push('ambient', '插话判断', purposes.ambient.profile, purposes.ambient.fallbacks, notes.join('，') || undefined);
  } else if (defaults?.ambient || defaults?.ambientFallbacks?.length) {
    push('defaults.ambient', '旁听（旧）', defaults.ambient, defaults.ambientFallbacks);
  }

  for (const task of Object.keys(purposes.decisions ?? {}).sort()) {
    const decision = purposes.decisions?.[task];
    if (!decision) continue;
    const notes: string[] = [];
    if (decision.mode) notes.push(`模式 ${decision.mode}`);
    if (decision.minConfidence !== undefined) notes.push(`门槛 ${decision.minConfidence}`);
    push(`decisions.${task}`, `决策 · ${task}`, decision.profile, undefined, notes.join('，') || undefined);
  }

  for (const agent of Object.keys(purposes.agents ?? {}).sort()) {
    const profileId = purposes.agents?.[agent];
    if (!profileId) continue;
    push(`agents.${agent}`, `Agent · ${agent}`, profileId, purposes.agentFallbacks?.[agent]);
  }

  const pushScoped = (scope: 'adapters' | 'endpoints', scopeLabel: string, map: Readonly<Record<string, ScopedPurposeSlice>> | undefined) => {
    for (const key of Object.keys(map ?? {}).sort()) {
      const entry = map?.[key];
      if (!entry) continue;
      if (entry.chat || entry.chatFallbacks?.length) {
        push(`${scope}.${key}.chat`, `${scopeLabel} · ${key}（聊天）`, entry.chat, entry.chatFallbacks);
      }
      if (entry.perception?.profile || entry.perception?.fallbacks?.length) {
        push(`${scope}.${key}.perception`, `${scopeLabel} · ${key}（识图）`, entry.perception.profile, entry.perception.fallbacks);
      }
    }
  };
  pushScoped('adapters', '适配器', purposes.adapters);
  pushScoped('endpoints', '端点', purposes.endpoints);

  for (const key of Object.keys(purposes.scenes ?? {}).sort()) {
    const entry = purposes.scenes?.[key];
    if (!entry) continue;
    if (entry.chat || entry.chatFallbacks?.length) {
      push(`scenes.${key}.chat`, `场景 · ${key}（聊天）`, entry.chat, entry.chatFallbacks);
    }
  }

  return rows;
}

export function formatPurposeList(rows: readonly PurposeListRow[]): string {
  if (!rows.length) return '当前未配置任何模型用途绑定。请在 Console「模型 → 用途」中配置。';
  const lines = [
    '| 用途 | 主模型 | 备用模型 | 说明 |',
    '|---|---|---|---|',
  ];
  for (const row of rows) {
    const model = row.model ?? '-';
    const fallbacks = row.fallbacks.length ? row.fallbacks.join(' → ') : '-';
    const note = row.note ?? '-';
    lines.push(`| ${row.label} (${row.purpose}) | ${model} | ${fallbacks} | ${note} |`);
  }
  return lines.join('\n');
}

export async function runPurposeList(input: Readonly<{ client: HostHttpConfig; json?: boolean; output?: AiOutput }>): Promise<boolean> {
  const output = input.output ?? processOutput;
  const root = { ...input.client, baseUrl: input.client.baseUrl.replace(/\/agent\/inference$/u, '') };
  const viewed = await hostGet<InferenceViewSlice>(root, '/agent/inference');
  if (!viewed.ok || !viewed.data) { fail(output, viewed); return false; }
  const rows = purposeRows(viewed.data);
  if (input.json) {
    output.log(JSON.stringify(rows, null, 2));
    return true;
  }
  output.log(formatPurposeList(rows));
  return true;
}

export async function runAccountAdd(input: Readonly<{
  client: HostHttpConfig; service: string; env: string; name?: string; test?: boolean; output?: AiOutput;
}>): Promise<boolean> {
  const output = input.output ?? processOutput;
  if (!VARIABLE.test(input.env)) {
    output.error(`环境变量名不合法：${input.env}`);
    process.exitCode = 1;
    return false;
  }
  const added = await hostPost<{ accountId: string; serviceId: string; createdService: boolean; result: { status: string } }>(
    input.client, '/cli/account/add', { service: input.service, env: input.env, ...(input.name ? { label: input.name } : {}) });
  if (!added.ok || !added.data) { fail(output, added); return false; }
  if (added.data.result.status !== 'committed') {
    output.error(`账号未保存（${added.data.result.status}），请重试`);
    process.exitCode = 1;
    return false;
  }
  output.log(`已添加 Host 账号 ${added.data.accountId}（读取环境变量 ${input.env}${added.data.createdService ? `，新建服务 ${added.data.serviceId}` : ''}）`);
  output.log('账号还没有模型配置时，请在 Console「模型」中为它添加模型并绑定用途。');
  if (input.test) return runAccountTest({ client: input.client, account: added.data.accountId, output });
  return true;
}

export async function runAccountTest(input: Readonly<{ client: HostHttpConfig; account: string; output?: AiOutput }>): Promise<boolean> {
  const output = input.output ?? processOutput;
  const tested = await hostPost<{ result: ProbeView }>(input.client, '/account/test', { accountId: input.account }, 60_000);
  if (!tested.ok || !tested.data) {
    if (tested.status === 422) output.error('该账号还没有语言模型配置，无法测试连接；请先在 Console 为它添加模型');
    else fail(output, tested);
    process.exitCode = 1;
    return false;
  }
  const line = describeProbe(tested.data.result);
  if (tested.data.result.status === 'ok') output.log(line);
  else { output.error(line); process.exitCode = 1; }
  return tested.data.result.status === 'ok';
}

export async function runRenameEnv(input: Readonly<{
  client: HostHttpConfig; account: string; from: string; to: string; reauthorize?: boolean; output?: AiOutput;
}>): Promise<boolean> {
  const output = input.output ?? processOutput;
  if (!VARIABLE.test(input.from) || !VARIABLE.test(input.to)) {
    output.error('环境变量名不合法');
    process.exitCode = 1;
    return false;
  }
  const renamed = await hostPost<{ accountId: string; credential: 'pending' | 'kept' | 'reset'; result: { status: string } }>(
    input.client, '/cli/account/rename-env',
    { account: input.account, from: input.from, to: input.to, ...(input.reauthorize ? { reauthorize: true } : {}) });
  if (!renamed.ok || !renamed.data) { fail(output, renamed); return false; }
  if (renamed.data.result.status !== 'committed') {
    output.error(`引用未修改（${renamed.data.result.status}），请重试`);
    process.exitCode = 1;
    return false;
  }
  output.log(`账号 ${renamed.data.accountId} 现在读取 ${input.to}（原 ${input.from}）`);
  output.log({
    kept: '新变量的值与原凭据一致，凭据保持可用。',
    pending: '账号还没有激活凭据：下次调用或 zhin ai account test 时按新变量激活。',
    reset: '已清除旧凭据：下次调用或 zhin ai account test 时按新变量重新授权。',
  }[renamed.data.credential]);
  return true;
}

/** Why `zhin ai purposes revert ambient-judge` was refused, in words (ADR 0066 D5.5). */
const REVERT_REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  'no-migration': '没有可回退的插话判断迁移记录（从未迁移，或迁移没有成功）',
  'already-reverted': '插话判断迁移已经回退过',
  changed: '插话判断（purposes.ambient）在迁移后被修改过，不能自动回退；需要时可按迁移记录手动恢复',
  conflict: '模型配置正在被其他操作修改，请稍后重试',
  'not-committed': '没有写入成功，请重试',
  'invalid-graph': '迁移前的旧写法现在已不成立（例如它引用的模型配置已被删除）',
  'pending-trigger-writes': '配置文件里有实例还没转换的插话设置',
});

/**
 * `zhin ai purposes revert ambient-judge`: restores the purposes the ADR 0066 migration replaced,
 * only while `purposes.ambient` is unchanged since. The yml keys the migration read
 * (`ai.trigger.ambient.minConfidence` / `mode`) and that were removed since (`zhin doctor --fix`)
 * are written back first, under the configuration write lock; if that is impossible nothing is
 * reverted (M2). Run it before downgrading to a version without `purposes.ambient`.
 */
type AmbientYml = Record<string, unknown>;

function readAmbientYml(document: unknown): AmbientYml | undefined {
  return (document as { ai?: { trigger?: { ambient?: AmbientYml } } }).ai?.trigger?.ambient;
}

/**
 * Sets the yml keys to `values` (R2: the values this version runs with win over different ones in
 * the file). Returns what was there before each key it touched, to undo the write.
 */
async function writeAmbientYml(configPath: string, values: Readonly<Record<string, unknown>>): Promise<Readonly<{
  previous: ReadonlyMap<string, unknown>; overwritten: readonly string[];
}>> {
  const config = createConfigDocument(configPath);
  const snapshot = await config.read();
  const ambient = readAmbientYml(snapshot.document);
  const previous = new Map<string, unknown>();
  const overwritten: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const present = ambient !== undefined && Object.hasOwn(ambient, key);
    if (present && normalizedTrigger(key, ambient[key]) === value) continue;
    previous.set(key, present ? ambient[key] : undefined);
    if (present) overwritten.push(key);
  }
  if (previous.size) {
    const prepared = await config.prepare(snapshot, [...previous.keys()].map(key => ({ op: 'set' as const, path: ['ai', 'trigger', 'ambient', key], value: values[key] })));
    await commitRootConfig(configPath, () => prepared.commit());
  }
  return { previous, overwritten };
}

/** Puts the touched yml keys back as they were (removed when they were absent). */
async function undoAmbientYml(configPath: string, previous: ReadonlyMap<string, unknown>): Promise<void> {
  if (!previous.size) return;
  const config = createConfigDocument(configPath);
  const snapshot = await config.read();
  const prepared = await config.prepare(snapshot, [...previous].map(([key, value]) => value === undefined
    ? { op: 'remove' as const, path: ['ai', 'trigger', 'ambient', key] }
    : { op: 'set' as const, path: ['ai', 'trigger', 'ambient', key], value }));
  await commitRootConfig(configPath, () => prepared.commit());
}

/**
 * Commits the root config file under the dependency transaction lock: a running transaction
 * restores that file on rollback, so a write meanwhile is refused instead of silently undone.
 */
function commitRootConfig<T>(configPath: string, commit: () => Promise<T>): Promise<T> {
  return withDependencyTransactionLock(dirname(configPath), commit);
}

type RevertResponse = { status: 'reverted'; graphRevision: number; yml?: Record<string, unknown>; lost?: string[] }
  | { status: 'ready'; yml?: Record<string, unknown>; lost?: string[] }
  | { status: 'refused'; reason: string; path?: string };

/**
 * `zhin ai purposes revert ambient-judge` (D5.5, R2). Order: mark the revert pending (no yml
 * conversion meanwhile) → dry run (what the yml must say, what an older version cannot express) →
 * write those yml values, the ones this version runs with winning over different ones in the file
 * (nothing is reverted when that fails) → commit the revert (the yml write is undone when it is
 * refused) → clear the mark. Run it before downgrading to a version without `purposes.ambient`.
 */
export async function runRevertAmbientJudge(input: Readonly<{ client: HostHttpConfig; configPath?: string; output?: AiOutput;
  /** Wait before reading the state again after an unanswered commit (T2). Default 1500 ms. */
  recheckDelayMs?: number }>): Promise<boolean> {
  const output = input.output ?? processOutput;
  const refuse = (reason: string, path?: string): false => {
    output.error(`未回退：${REVERT_REFUSALS[reason] ?? reason}${path ? `（位置 ${path}）` : ''}`);
    process.exitCode = 1;
    return false;
  };
  const viewed = await hostGet<AmbientJudgeView>(input.client, '/ambient-judge');
  if (!viewed.ok || !viewed.data) { fail(output, viewed); return false; }
  const migrated = viewed.data.migration?.status === 'migrated';
  if (migrated) {
    const marked = await hostPost<{ status: string }>(input.client, '/cli/purposes/revert-ambient-judge/pending', { pending: true });
    if (!marked.ok || marked.data?.status !== 'pending') {
      if (!marked.ok) fail(output, marked);
      else refuse(marked.data?.status === 'no-migration' ? 'no-migration' : 'conflict');
      // Not ours to clear: nothing was marked by this run.
      return false;
    }
  }
  try {
    // The file's retired keys before anything is written: a write not converted yet blocks the revert (S1).
    let fileTrigger: Readonly<Record<string, unknown>> = {};
    if (input.configPath) {
      try { fileTrigger = retiredAmbientTriggerValues((await createConfigDocument(input.configPath).read()).document); }
      catch { /* An unreadable file fails the write below, before anything is reverted. */ }
    }
    /** T3: the only change is a converted yml value removed from the file since; say how to unblock. */
    const restoreHint = (restore: Readonly<Record<string, unknown>>): false => {
      const lines = Object.entries(restore).map(([key, value]) => `${key} 改回 ${JSON.stringify(value)}`);
      output.error(`未回退：插话判断里的 ${Object.keys(restore).join('、')} 是从配置文件转换来的，但配置文件里已经没有这一项（例如被 zhin doctor --fix 删掉了），回退后旧版本会丢掉它。`);
      output.error(`把配置文件 zhin.config.yml 的 ${lines.join('、')} 后，就可以回退。`);
      process.exitCode = 1;
      return false;
    };
    const pendingWrites = (keys: readonly string[]): false => {
      output.error(`未回退：配置文件里的 ${keys.join('、')} 是迁移之后写入、实例还没转到插话判断的值，现在回退会把它覆盖掉。`);
      output.error('请先让实例重新加载配置（或重启实例）完成转换，再重新运行本命令。');
      process.exitCode = 1;
      return false;
    };
    const dry = await hostPost<RevertResponse>(input.client, '/cli/purposes/revert-ambient-judge', { dryRun: true, trigger: fileTrigger });
    if (!dry.ok || !dry.data) { fail(output, dry); return false; }
    if (dry.data.status === 'refused') {
      const refusal = dry.data as { reason: string; path?: string; keys?: string[]; restore?: Record<string, unknown> };
      if (refusal.reason === 'pending-trigger-writes') return pendingWrites(refusal.keys ?? []);
      if (refusal.restore) return restoreHint(refusal.restore);
      return refuse(refusal.reason, refusal.path);
    }
    const yml = dry.data.yml ?? {};
    const lost = [...(dry.data.lost ?? [])];
    let written: Awaited<ReturnType<typeof writeAmbientYml>> = { previous: new Map(), overwritten: [] };
    if (Object.keys(yml).length) {
      const manual = Object.entries(yml).map(([key, value]) => `ai.trigger.ambient.${key}: ${JSON.stringify(value)}`).join('、');
      let pending: string[] = [];
      try {
        if (!input.configPath) throw new Error('未找到配置文件');
        // The same rule once more on the file as it is right before the write (S1).
        const current = retiredAmbientTriggerValues((await createConfigDocument(input.configPath).read()).document);
        pending = pendingAmbientTriggerKeys(viewed.data, current).map(key => `ai.trigger.ambient.${key}`);
        if (!pending.length) written = await writeAmbientYml(input.configPath, yml);
      } catch (error) {
        output.error(`未回退：配置文件需要 ${manual}，但无法写入（${error instanceof Error ? error.message.split('\n')[0] : String(error)}）。`);
        output.error(`请先在 zhin.config.yml 的 ai.trigger.ambient 下手工写上 ${manual}，再重新运行本命令。`);
        process.exitCode = 1;
        return false;
      }
      if (pending.length) return pendingWrites(pending);
    }
    /** Puts the yml back; when that fails, says what the file said so a person can restore it (S4). */
    const undo = async (): Promise<void> => {
      if (!input.configPath || !written.previous.size) return;
      try { await undoAmbientYml(input.configPath, written.previous); }
      catch (error) {
        output.error(`配置文件没能恢复（${error instanceof Error ? error.message.split('\n')[0] : String(error)}）。请手工把 ${input.configPath} 的 ai.trigger.ambient 改回：`);
        for (const [key, value] of written.previous) output.error(`  · ${key}: ${value === undefined ? '（删除这一项）' : JSON.stringify(value)}`);
        process.exitCode = 1;
      }
    };
    const reverted = await hostPost<RevertResponse>(input.client, '/cli/purposes/revert-ambient-judge', { trigger: fileTrigger });
    let graphRevision: number | undefined;
    if (!reverted.ok || !reverted.data) {
      // No answer is no proof that nothing was reverted (S2): ask the instance what happened.
      const readStatus = async () => {
        const state = await hostGet<AmbientJudgeView>(input.client, '/ambient-judge').catch(() => undefined);
        return state?.ok ? state.data?.migration?.status : undefined;
      };
      let status = await readStatus();
      if (status === 'migrated') {
        // The instance may still be committing this very request (T2): look again before undoing.
        await new Promise(resolve => setTimeout(resolve, input.recheckDelayMs ?? 1_500));
        status = await readStatus();
        if (status === 'migrated') {
          await undo();
          fail(output, reverted);
          return false;
        }
      }
      if (status !== 'reverted') {
        output.error(`回退请求没有得到回应（${reverted.error ?? `HTTP ${reverted.status}`}），也读不到迁移状态，无法确认是否已回退；配置文件保持写入后的样子。`);
        output.error('请运行 zhin doctor --verbose 查看「插话判断迁移」：显示已回退就不用再处理；仍显示已迁移，就把配置文件的 ai.trigger.ambient 按下面恢复后重新运行本命令：');
        for (const [key, value] of written.previous) output.error(`  · ${key}: ${value === undefined ? '（删除这一项）' : JSON.stringify(value)}`);
        process.exitCode = 1;
        return false;
      }
      // Reverted after all: the yml stays.
    } else if (reverted.data.status !== 'reverted') {
      await undo();
      const refusal = reverted.data as { reason?: string; path?: string; keys?: string[]; restore?: Record<string, unknown> };
      if (refusal.reason === 'pending-trigger-writes') return pendingWrites(refusal.keys ?? []);
      if (refusal.restore) return restoreHint(refusal.restore);
      return refuse(refusal.reason ?? 'not-committed', refusal.path);
    } else {
      graphRevision = reverted.data.graphRevision;
      const final = reverted.data.yml ?? {};
      if (JSON.stringify(final) !== JSON.stringify(yml)) {
        // Reverted, with other yml values than the dry run gave (T1): the file follows the final result.
        try {
          if (!input.configPath) throw new Error('未找到配置文件');
          await writeAmbientYml(input.configPath, final);
          output.log(`配置文件已按回退的最终结果更新：${Object.entries(final).map(([key, value]) => `ai.trigger.ambient.${key}: ${JSON.stringify(value)}`).join('、') || '（无需写入）'}。`);
          Object.assign(yml, final);
        } catch (error) {
          output.log(`已回退插话判断迁移：模型配置恢复为迁移前的旧写法（修订号 ${graphRevision}）。`);
          output.error(`已回退，但配置文件需要手工修改（${error instanceof Error ? error.message.split('\n')[0] : String(error)}）。请把 ai.trigger.ambient 改成：`);
          for (const [key, value] of Object.entries(final)) output.error(`  · ${key}: ${JSON.stringify(value)}`);
          process.exitCode = 1;
          return true;
        }
      }
    }
    output.log(`已回退插话判断迁移：模型配置恢复为迁移前的旧写法${graphRevision !== undefined ? `（修订号 ${graphRevision}）` : ''}。`);
    if (written.previous.size) {
      output.log(`已在配置文件写入 ${[...written.previous.keys()].map(key => `ai.trigger.ambient.${key}: ${JSON.stringify(yml[key])}`).join('、')}；当前版本已按这些值运行。`);
    }
    if (written.overwritten.length) {
      output.log(`其中覆盖了配置文件里原有的不同值：${written.overwritten.map(key => `ai.trigger.ambient.${key}（原为 ${JSON.stringify(written.previous.get(key))}）`).join('、')}。`);
    }
    if (lost.length) {
      output.error('以下设置旧版本无法读取，降级后它们会失效或行为不同：');
      for (const line of lost) output.error(`  · ${line}`);
      output.error('降级前请手工处理：在 Console 改成旧版本能表达的配置后再回退；处理完之前不要降级。');
      process.exitCode = 1;
      return true;
    }
    output.log('现在可以降级到旧版本。');
    output.log('不降级时，当前版本会按旧写法换算运行，行为不变；在 Console「插话判断」保存一次即改回新写法。');
    return true;
  } finally {
    if (migrated) await hostPost(input.client, '/cli/purposes/revert-ambient-judge/pending', { pending: false }).catch(() => undefined);
  }
}

async function requireLocal(root: string): Promise<HostHttpConfig | undefined> {
  const client = await localInstanceClient(root);
  if (!client) {
    console.error('该命令只能经本机网关执行：请先在项目目录运行 zhin start');
    process.exitCode = 1;
  }
  return client;
}

function createAccountCommand(): Command {
  const accountCommand = new Command('account').description('管理引用 Host 环境变量的模型账号（仅本机）');

  accountCommand.command('list')
    .description('列出 Host 模型账号：id、名称、服务、引用的环境变量名（不含值）与状态')
    .option('--json', '以 JSON 输出')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (options: { json?: boolean; cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runAccountList({ client, json: options.json });
    });

  accountCommand.command('add')
    .description('新增 Host API Key 账号，从 Host 环境变量读取密钥（不回显值）')
    .requiredOption('--service <service>', '已有服务的 id 或名称，或内置服务类型（如 openai、deepseek，使用官方地址）')
    .requiredOption('--env <NAME>', '环境变量名（如 OPENAI_API_KEY）')
    .option('--name <label>', '名称：用于账号；新建服务时也用作服务名称（不写时服务名用驱动名，如 Anthropic）')
    .option('--test', '添加后立即做一次连接测试')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (options: { service: string; env: string; name?: string; test?: boolean; cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runAccountAdd({ client, service: options.service, env: options.env, name: options.name, test: options.test });
    });

  accountCommand.command('rename-env')
    .description('修改 Host 账号引用的环境变量名（账号身份不变，只换取值来源）')
    .argument('<account>', '账号 id 或名称')
    .argument('<OLD>', '当前引用的变量名')
    .argument('<NEW>', '新的变量名')
    .option('--reauthorize', '新变量的值与原凭据不同时，确认清除旧凭据并按新变量重新授权')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (account: string, from: string, to: string, options: { reauthorize?: boolean; cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runRenameEnv({ client, account, from, to, reauthorize: options.reauthorize });
    });

  accountCommand.command('test')
    .description('对账号做一次带工具的最小对话请求，成功时顺带激活凭据')
    .argument('<account>', '账号 id')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (account: string, options: { cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runAccountTest({ client, account });
    });

  return accountCommand;
}

function createPurposesCommand(): Command {
  const purposesCommand = new Command('purposes')
    .description('模型用途（本机）：查看当前用途与主备模型绑定，或回退迁移')
    .option('--json', '以 JSON 输出')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (options: { json?: boolean; cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runPurposeList({ client, json: options.json });
    });

  purposesCommand.command('list')
    .description('列出当前生效的模型用途、主模型与备用模型链')
    .option('--json', '以 JSON 输出')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (options: { json?: boolean; cwd?: string }) => {
      const client = await requireLocal(options.cwd ?? process.cwd());
      if (client) await runPurposeList({ client, json: options.json });
    });

  purposesCommand.command('revert')
    .description('回退一次配置迁移：ambient-judge 把插话判断恢复为迁移前的旧写法（降级到旧版本前运行）')
    .argument('<migration>', '迁移名：ambient-judge')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (migration: string, options: { cwd?: string }) => {
      if (migration !== 'ambient-judge') {
        console.error(`未知的迁移：${migration}（可回退：ambient-judge）`);
        process.exitCode = 1;
        return;
      }
      const root = options.cwd ?? process.cwd();
      const client = await requireLocal(root);
      const configFile = findConfigFile(root);
      if (client) await runRevertAmbientJudge({ client, ...(configFile ? { configPath: join(root, configFile) } : {}) });
    });

  return purposesCommand;
}

export interface RunMigrateConfigOptions {
  readonly cwd?: string;
  readonly write?: boolean;
  readonly json?: boolean;
  readonly outputFile?: string;
  readonly output?: AiOutput;
}

/** `zhin ai migrate-config`: preview (dry-run) or write Layer 1/2 orthogonal AI config migration. */
export async function runMigrateConfig(options: RunMigrateConfigOptions = {}): Promise<boolean> {
  const output = options.output ?? processOutput;
  const root = resolve(options.cwd ?? process.cwd());
  try {
    const result = await migrateProjectAiConfig(root, { write: Boolean(options.write) });
    let outputPath: string | undefined;
    if (options.outputFile) {
      outputPath = resolve(root, options.outputFile);
      await mkdir(dirname(outputPath), { recursive: true });
      await atomicWriteFile(outputPath, result.migratedYaml, { mode: 0o600 });
    }

    if (options.json) {
      output.log(JSON.stringify({
        mode: options.write ? 'write' : 'dry-run',
        ...(outputPath ? { outputPath } : {}),
        migratedYaml: result.migratedYaml,
        summary: result.summary,
        ...(result.backupPath ? { backupPath: result.backupPath } : {}),
      }, null, 2));
      return true;
    }

    if (!result.hasConfig) {
      output.log('未找到 zhin.config.yml 或 ai.plan.yml，无需迁移。');
      if (outputPath) output.log(`已写入空配置预览到：${outputPath}`);
      return true;
    }

    const { beforeLeafCount, afterLeafCount, deprecations, movedFiles } = result.summary;
    const delta = beforeLeafCount - afterLeafCount;
    const pct = beforeLeafCount > 0 && delta > 0
      ? `（精简 ${((delta / beforeLeafCount) * 100).toFixed(1)}%）`
      : '';

    output.log(options.write ? '✓ AI 配置迁移已完成' : '[dry-run] AI 配置迁移预览（未修改原文件）');
    output.log(`配置叶子数：${beforeLeafCount} -> ${afterLeafCount}${pct}`);
    if (result.backupPath) output.log(`已备份原配置：${result.backupPath}`);
    if (result.configPath && options.write) output.log(`已更新配置文件：${result.configPath}`);
    if (outputPath) output.log(`已写入预览 YAML：${outputPath}`);
    if (movedFiles.length > 0) {
      output.log('已归档文件：');
      for (const moved of movedFiles) output.log(`  · ${moved}`);
    }
    if (deprecations.length > 0) {
      output.log(`迁移与废弃项（${deprecations.length}）：`);
      for (const item of deprecations) output.log(`  · ${item}`);
    } else {
      output.log('未检测到需要迁移的旧版 AI 配置项。');
    }

    if (!options.write && !outputPath) {
      output.log('');
      output.log('--- 迁移后 YAML 预览 ---');
      output.log(result.migratedYaml.trimEnd());
      output.log('--- 预览结束 ---');
      output.log('运行 zhin ai migrate-config --write 确认写入并备份原文件。');
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (options.json) {
      output.error(JSON.stringify({ error: message }));
    } else {
      output.error(`AI 配置迁移失败：${message}`);
    }
    process.exitCode = 1;
    return false;
  }
}

function createMigrateConfigCommand(): Command {
  return new Command('migrate-config')
    .description('将分散的旧版 AI 配置（zhin.config.yml / ai.plan.yml）迁移为正交的 Layer 1/2 结构（默认 dry-run 预览）')
    .option('--write', '写入迁移后的配置并备份原配置到 .zhin/backups/')
    .option('--json', '以机器可读 JSON 输出迁移报告')
    .option('--output <file>', '将预览 YAML 写入指定文件')
    .option('--cwd <dir>', '项目根目录（默认当前目录）')
    .action(async (options: { write?: boolean; json?: boolean; output?: string; cwd?: string }) => {
      await runMigrateConfig({
        write: options.write,
        json: options.json,
        outputFile: options.output,
        cwd: options.cwd,
      });
    });
}

export function createAiCommand(options?: Readonly<{ agentCommand?: Command }>): Command {
  return new Command('ai')
    .description('AI 管理：模型服务、用量、追踪与 Agent 能力')
    .addCommand(createAccountCommand())
    .addCommand(createPurposesCommand())
    .addCommand(createMigrateConfigCommand())
    .addCommand(createUsageCommand())
    .addCommand(createTraceCommand())
    .addCommand(options?.agentCommand ?? new Command('agent').description('查看 Agent 能力 / Inspect Agent capabilities'));
}

export const aiCommand = createAiCommand();
