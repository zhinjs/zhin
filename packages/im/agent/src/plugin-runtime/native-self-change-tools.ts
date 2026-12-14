/**
 * `change_draft`（ADR 0040 §2，切片 B）：模型只能**起草**一次受控自我变更，不能让它生效。
 *
 * - `risk: 'safe'`：草稿由宿主写进 `.zhin/changes/<id>/files/`（暂存区，不在生产目录）；只能新建或改
 *   **自己发起的** `draft`。路径白名单、禁止的配置键、配额都由 `SelfChangeStore` 在写盘前校验。
 * - 写入后宿主生成预览（diff 摘要 + `InvalidationPlanner` 影响面 + 配置补丁重载级别）并挂到草稿上，
 *   作为后续试跑（切片 C）与审批卡（切片 D）的展示内容。
 * - 随后宿主自动试跑（§3）：通过 → `ready`；失败 → `trial_failed`（终态），错误交回模型重新起草。
 * - 试跑通过即提交审批（§4，切片 D）：`pending` + G6 `self` 审批卡；同一会话已有待审变更时不起草新变更。
 * - 影响面是 `process`（需要重启）而本实例没有守护进程时不提交审批，停在 `ready`（#1051 F1，Q6=A）。
 * - 只在 IM 会话里可用：审计与回报需要发起会话与发起人。
 * - 起草人只能是主人或 IM 审批人（#1051 F4，Q3=B）：其他人的回合里工具不出现在工具面；万一被调用，
 *   拒绝并审计 `change_draft_forbidden`。全实例同时待审 ≤ 3（`change_pending_cap_reached`）。
 */
import {
  defineAgentTool,
  toolFeatureId,
  type AgentToolDefinition,
  type ToolExecutionContext,
} from '@zhin.js/tool';
import { MAX_CHANGE_FILES } from '../self-change/policy.js';
import {
  buildSelfChangePreview,
  describeSelfChangeImpact,
  type SelfChangeImpactPort,
  type SelfChangePreview,
} from '../self-change/preview.js';
import {
  SelfChangePendingCapError,
  SelfChangePendingLimitError,
  type SelfChangeApprovals,
} from '../self-change/approval.js';
import { canDraftSelfChange, SelfChangeDraftForbiddenError } from '../self-change/drafters.js';
import type { ToolHardGateImApprovalSettings } from '../security/tool-hard-gate.js';
import type { SelfChangeDraftFile, SelfChangeRecord, SelfChangeStore } from '../self-change/store.js';
import { runSelfChangeTrial, type SelfChangeTrialOptions, type SelfChangeTrialResult } from '../self-change/trial.js';

export const SELF_CHANGE_DRAFT_TOOL_NAME = 'change_draft';

export interface NativeSelfChangeToolFeature {
  readonly feature: typeof toolFeatureId;
  readonly name: string;
  readonly definition: Readonly<AgentToolDefinition<Record<string, unknown>, string>>;
}

export interface NativeSelfChangeToolSources {
  readonly store: () => SelfChangeStore | undefined;
  /** 影响面判定；缺省时按保守估计（文件 → 热重载，配置 → 重启）。 */
  readonly impact?: () => SelfChangeImpactPort | undefined;
  /** 试跑选项（JSX 语法检查器、插件根）。 */
  readonly trial?: () => SelfChangeTrialOptions | undefined;
  /** 审批提交（切片 D）；缺省时试跑通过的变更停在 `ready`。 */
  readonly approvals?: () => SelfChangeApprovals | undefined;
  /**
   * 受控重启能否把进程拉起来（有守护进程、不是 `--once`）；缺省视为可以。
   * false 时影响面为 `process` 的变更不提交审批（批准了也只会停机）。
   */
  readonly restartSupported?: () => boolean;
  /**
   * 读最新的 IM 审批设置：开启时 `approverIds` 里的人也能起草（#1051 F4）。缺省时只有主人能起草。
   */
  readonly imApproval?: () => ToolHardGateImApprovalSettings | undefined;
}

export function createNativeSelfChangeToolFeatures(sources: NativeSelfChangeToolSources): readonly NativeSelfChangeToolFeature[] {
  return Object.freeze([
    Object.freeze({
      feature: toolFeatureId,
      name: SELF_CHANGE_DRAFT_TOOL_NAME,
      definition: defineAgentTool<Record<string, unknown>, string>({
        description: 'Draft a change to this bot itself when the user asks you to add/modify a command, handler, tool, skill, '
          + 'BOT.md / AGENTS.md (the bot reads the root BOT.md instead of AGENTS.md when it exists), or a config field (e.g. "add a /ping command that replies pong"). The change is only STAGED: it is '
          + 'not live until the host trial-runs it and the owner approves it. Writable: plugin convention dirs '
          + '(commands/, middlewares/, handlers/, tools/, components/, skills/, agents/), root BOT.md and root AGENTS.md, skills/**. '
          + 'Root config files only via config_patch; lockfiles, node_modules, .env*, .zhin/** and security settings '
          + '(ai.agent.toolHardGate, execApprovalMode, masterShell) are always refused. The host trial-runs the draft right away '
          + '(syntax, default export, forbidden imports, SKILL.md, then loading it in an offline trial runtime and running the plugin\'s own tests in an isolated container); a failed trial closes it and you start a new change. '
          + 'Never write these files with other tools.',
        minimalDescription: 'Stage a bot file or config change for host trial-run and owner approval.',
        inputSchema: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            change_id: Object.freeze({
              type: 'string',
              description: 'Id of your own change still in draft to revise. Usually omit: every call starts a new change.',
            }),
            files: Object.freeze({
              type: 'array',
              maxItems: MAX_CHANGE_FILES,
              description: 'Complete new content per target file (paths relative to the project root), or delete: true.',
              items: Object.freeze({
                type: 'object',
                properties: Object.freeze({
                  path: Object.freeze({ type: 'string', description: 'Target file path relative to the project root' }),
                  content: Object.freeze({ type: 'string', description: 'Complete new UTF-8 file content (omit when delete is true)' }),
                  delete: Object.freeze({ type: 'boolean', description: 'Set true to delete this file' }),
                }),
                required: Object.freeze(['path']),
              }),
            }),
            config_patch: Object.freeze({
              type: 'object',
              description: 'Field-level config edits. expected_revision is the config revision you read.',
              properties: Object.freeze({
                expected_revision: Object.freeze({ type: 'string', description: 'Config revision previously read from the bot config' }),
                patches: Object.freeze({
                  type: 'array',
                  items: Object.freeze({
                    type: 'object',
                    properties: Object.freeze({
                      op: Object.freeze({ type: 'string', enum: Object.freeze(['set', 'remove']), description: 'Patch operation: "set" or "remove"' }),
                      path: Object.freeze({ type: 'array', items: Object.freeze({ type: 'string' }), description: 'Config key path segments, e.g. [\'ai\', \'locale\']' }),
                      value_json: Object.freeze({ type: 'string', description: 'JSON-encoded new value for op=set, e.g. "true", "30", "\\"zh-CN\\"".' }),
                    }),
                    required: Object.freeze(['op', 'path']),
                  }),
                }),
              }),
              required: Object.freeze(['expected_revision', 'patches']),
            }),
            summary: Object.freeze({
              type: 'string',
              maxLength: 200,
              description: 'One sentence describing the change for the approval card, in the user\'s language.',
            }),
          }),
          required: Object.freeze(['summary']),
        }),
        requiresApproval: 'never',
        risk: 'safe',
        // F4：只对主人 / 审批人可见；静态查询（无发起人）一律不可见。
        isAvailable: ({ origin, principal }) => origin.kind === 'im' && principal !== undefined
          && mayDraft(sources, origin.platform, principal),
        execute: async (input, context) => draftSelfChange(sources, input, context),
      }) as Readonly<AgentToolDefinition<Record<string, unknown>, string>>,
    }),
  ]);
}

async function draftSelfChange(
  sources: NativeSelfChangeToolSources,
  input: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<string> {
  const store = sources.store();
  if (!store) throw new Error('self-change drafts are unavailable');
  const origin = context.origin;
  if (origin.kind !== 'im') throw new TypeError('change_draft only works inside an IM conversation');
  const userId = context.principal?.subjectId?.trim() || '';
  if (!userId) throw new TypeError('change_draft needs a known requester');
  const files = Array.isArray(input.files) ? input.files.map(toDraftFile) : [];
  const configPatch = toConfigPatch(input.config_patch);
  const changeId = typeof input.change_id === 'string' && input.change_id.trim() ? input.change_id.trim() : undefined;
  const changeOrigin = { platform: origin.platform, sceneId: `${origin.scope}:${origin.sceneId}`, userId, endpoint: origin.endpoint };
  // F4 兜底：工具面已对其他人隐藏，这里再拒一次并留审计（不写暂存、不试跑）。
  if (!mayDraft(sources, origin.platform, { subjectId: userId, roles: context.principal.roles })) {
    store.auditRequest(changeOrigin, 'change_draft_forbidden', { scope: origin.scope }, { turnId: context.turnId });
    throw new SelfChangeDraftForbiddenError();
  }
  const approvals = sources.approvals?.();
  // §4：同一会话同时最多 1 个待审变更——先拒绝，不写暂存、不试跑。
  const waiting = approvals ? await approvals.pendingFor(changeOrigin) : null;
  if (waiting) return describeWaiting(waiting);
  // F4：全实例待审已满——同样先拒绝，等主人处理掉几张再起草。
  const pendingTotal = approvals ? await approvals.pendingCount() : 0;
  if (approvals && pendingTotal >= approvals.maxPending) {
    store.auditRequest(changeOrigin, 'change_pending_cap_reached', { pending: pendingTotal, limit: approvals.maxPending }, { turnId: context.turnId });
    return describePendingCap(pendingTotal, approvals.maxPending);
  }
  const record = await store.draft({
    ...(changeId ? { id: changeId } : {}),
    origin: changeOrigin,
    files,
    ...(configPatch !== undefined ? { configPatch } : {}),
    actor: 'model',
    turnId: context.turnId,
  });
  const preview = await buildSelfChangePreview({
    projectRoot: store.projectRoot,
    contentHash: record.contentHash,
    files: record.files,
    configPatch: record.configPatch,
    readStaged: target => store.readStagedFile(record.id, target),
    impact: sources.impact?.(),
    summary: typeof input.summary === 'string' ? input.summary : null,
  });
  await store.attachPlan(record.id, record.contentHash, preview);
  const trialed = await runSelfChangeTrial(store, record.id, { ...(sources.trial?.() ?? {}), turnId: context.turnId });
  if (trialed.status !== 'ready' || !approvals) return describeDraft(trialed, preview);
  const restartSupported = sources.restartSupported?.() ?? true;
  if (preview.impact.kind === 'process' && !restartSupported) {
    store.audit(trialed, 'change_restart_unavailable', 'policy', { impact: preview.impact.kind });
    return describeDraft(trialed, preview, { restartUnavailable: true });
  }
  try {
    const submitted = await approvals.submit(trialed.id, { turnId: context.turnId });
    return describeDraft(submitted.record, preview, { approvalId: submitted.approvalId });
  } catch (error) {
    // 并发起草时另一个变更先提交：这个留在 `ready`，24 小时后按 §6a 过期清理。
    if (error instanceof SelfChangePendingLimitError) return describeDraft(trialed, preview, { blockedBy: error.pendingId });
    if (error instanceof SelfChangePendingCapError) {
      store.audit(trialed, 'change_pending_cap_reached', 'policy', { pending: error.pending, limit: error.limit });
      return describeDraft(trialed, preview, { pendingCap: error.limit });
    }
    throw error;
  }
}

function mayDraft(
  sources: NativeSelfChangeToolSources,
  platform: string,
  principal: { readonly subjectId: string; readonly roles: readonly string[] },
): boolean {
  let imApproval: ToolHardGateImApprovalSettings | undefined;
  try {
    imApproval = sources.imApproval?.();
  } catch {
    imApproval = undefined; // 读不到配置就只认主人（fail closed）。
  }
  return canDraftSelfChange({ platform, subjectId: principal.subjectId, roles: principal.roles }, imApproval);
}

function describePendingCap(pending: number, limit: number): string {
  return [
    `${pending} changes to this bot are already waiting for the owner's approval (at most ${limit} at a time), so no new change was drafted.`,
    'Tell the user to ask again after the owner approves or rejects the waiting ones (in a private chat or in the Console). '
      + 'Do not write these files with other tools.',
  ].join('\n');
}

function describeWaiting(record: SelfChangeRecord): string {
  return [
    `Change ${record.id} from this conversation is still waiting for the owner's approval, so no new change was drafted.`,
    'Tell the user it is waiting for approval (the owner settles it in a private chat or in the Console); '
      + 'draft the next change only after it is approved, rejected, or expired. Do not write these files with other tools.',
  ].join('\n');
}

function toDraftFile(raw: unknown): SelfChangeDraftFile {
  const file = (raw && typeof raw === 'object' ? raw : {}) as { path?: unknown; content?: unknown; delete?: unknown };
  const target = typeof file.path === 'string' ? file.path : '';
  if (file.delete === true) return { path: target, delete: true };
  // 缺 content 交给存储报错（`content must be a string`），这里不猜。
  return typeof file.content === 'string' ? { path: target, content: file.content } : { path: target };
}

/**
 * 工具入参用蛇形命名、`value_json` 传值（JSON Schema 要求每个节点有 `type`，任意值只能编码成字符串）；
 * 存储沿用 Console `config:patch` 的 `expectedRevision` / `patches` / `value`。形状校验交给存储。
 */
function toConfigPatch(raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return raw;
  const value = raw as { expected_revision?: unknown; expectedRevision?: unknown; patches?: unknown };
  const patches = Array.isArray(value.patches) ? value.patches.map(toConfigOperation) : value.patches;
  return { expectedRevision: value.expected_revision ?? value.expectedRevision, patches };
}

function toConfigOperation(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const { value_json: encoded, ...rest } = raw as { value_json?: unknown; [key: string]: unknown };
  if (encoded === undefined || rest.op !== 'set' || 'value' in rest) return rest;
  if (typeof encoded !== 'string') throw new TypeError('config_patch value_json must be a JSON string');
  try {
    return { ...rest, value: JSON.parse(encoded) as unknown };
  } catch {
    throw new TypeError(`config_patch value_json is not valid JSON: ${encoded.slice(0, 80)}`);
  }
}

function describeDraft(
  record: SelfChangeRecord,
  preview: SelfChangePreview,
  submission: { approvalId?: string; blockedBy?: string; pendingCap?: number; restartUnavailable?: boolean } = {},
): string {
  const lines = preview.files.map((file) => {
    const counts = file.kind === 'delete' ? `-${file.removed}` : `+${file.added} -${file.removed}`;
    return `- ${file.kind} ${file.path} (${counts}${file.truncated ? ', not compared' : ''})`;
  });
  if (record.configPatch) {
    lines.push(`- config: ${record.configPatch.patches.map(patch => `${patch.op} ${patch.path.join('.')}`).join(', ')}`);
  }
  const impact = `Impact: ${describeSelfChangeImpact(preview.impact)}.`;
  if (record.status === 'trial_failed') {
    return [
      `Change draft ${record.id} FAILED its trial run and is closed; nothing was applied and no approval was requested.`,
      ...lines,
      'Problems:',
      ...(record.error ?? 'trial failed').split('\n').map(line => `- ${line}`),
      'Fix the problems and call change_draft again WITHOUT change_id (start a new change) with the full file list. '
        + 'Do not write these files with other tools.',
    ].join('\n');
  }
  const trial = record.trial as SelfChangeTrialResult | null;
  const skipped = trial?.checks.filter(check => check.status === 'skipped').length ?? 0;
  const loaded = trial?.checks.some(check => check.check === 'sandbox_load' && check.status === 'passed') ?? false;
  const tested = trial?.checks.some(check => check.check === 'plugin_tests' && check.status === 'passed') ?? false;
  const stages = loaded ? `static checks + trial-runtime load${tested ? ' + plugin tests' : ''}` : '';
  return [
    `Change draft ${record.id} saved (revision ${record.revision}) and passed the ${stages ? `trial run (${stages})` : 'static trial run'}${skipped ? ` (${skipped} check(s) skipped)` : ''}. `
      + 'It is NOT live: it is staged outside the project and still needs the owner\'s approval.',
    ...lines,
    impact,
    ...(submission.approvalId
      ? [`Submitted for approval (card ${submission.approvalId}): the owner gets it in a private chat or in the Console, never in a group; it expires in 24 hours.`]
      : submission.blockedBy
        ? [`Not submitted: change ${submission.blockedBy} from this conversation is still waiting for approval.`]
        : submission.pendingCap
          ? [`Not submitted: ${submission.pendingCap} changes are already waiting for approval across this bot; `
            + 'ask again after the owner settles some of them.']
          : submission.restartUnavailable
            ? ['Not submitted for approval: this change needs a process restart, but this instance runs without a supervisor '
              + '(started with --once or outside `zhin start`), so it cannot restart itself and approving would only stop the bot. '
              + 'Tell the user it cannot go live automatically here: the owner has to run the bot under `zhin start` '
              + '(which restarts it) and ask again.']
            : []),
    'Tell the user briefly what was drafted and that it is waiting; do not claim it is active and do not write these files with other tools. '
      + 'To change it further, call change_draft again WITHOUT change_id (start a new change) with the full file list.',
  ].join('\n');
}
