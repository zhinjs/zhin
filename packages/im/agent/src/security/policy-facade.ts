/**
 * 统一工具安全策略门面（policy facade）
 *
 * 本模块把各策略层声明为一张按 priority 排序的策略表，`runToolPolicies` 依序执行，
 * 第一个终结决策（deny 或需 Owner 确认）即短路返回，`decisions` 记录已执行层。
 *
 * 层顺序：
 *   role-gate → bash-command-safety → dangerous-tool-approval → bash-sensitive-read
 *   → file-permission-matrix（文件写类 + 显式 read）→ bash-file-permission
 *   → memory-write-path（写类且有 filePath）→ sensitive-path（有 filePath）
 *   → blocked-device-path（写类且有 filePath；read_file 经 devicePathGuard 显式启用）
 *   → workspace-access（写类且有 filePath）
 *   → exec-policy（有 command 且给 config）
 *
 * memory-write-path / blocked-device-path / workspace-access 仅对写操作生效；
 * read 类工具由文件权限矩阵和显式 devicePathGuard 约束。
 */

import { NETWORK_DISABLED_REASON, NETWORK_TOOL_NAMES } from './network-authority.js';
import type { Message } from '@zhin.js/core';
import type { ZhinAgentConfig } from '../config/index.js';
import { checkMemoryWritePath } from '../memory-layers.js';
import { isAmbientTurn } from '../user-relation-turn.js';
import { ADMIN_APPROVABLE_TOOL_TAG } from './admin-approvable.js';
import { nameHighRiskCategory } from './provenance.js';
import {
  TRUST_LEVEL_POLICY,
  TRUST_RESTRICTION_REASON,
  hasNonAsciiToolName,
  isBuiltinSideEffectToolName,
  toolNameSpellings,
  isToolAboveTrust,
  resolveTurnTrustLevel,
} from './trust-level.js';
import {
  checkFileAccess,
  checkBashCommandSafety,
  extractBashReadPaths,
  isBlockedDevicePath,
} from './file-policy.js';
import {
  checkBashFilePermission,
  checkFilePermission,
  formatFilePermissionMessage,
  toolRequesterRoleToFileRole,
  type FileOperation,
  type FilePermissionResult,
} from './file-role-policy.js';
import {
  checkBashSensitiveReadAccess,
  checkDangerousToolAccess,
  checkFileToolAccess,
  checkSensitiveFilePathAccess,
  toDenyError,
  toOwnerSignal,
  type DangerousToolDecision,
  type FileToolName,
} from './dangerous-tool-policy.js';
import { checkExecPolicyWithOptions, checkTurnExecPolicy, checkUnattendedExecPreset } from './exec-policy.js';
import { resolveToolRequesterRole, type ToolRequesterRole } from './owner-approval-runtime.js';
import {
  checkUrlNetworkAccess,
  extractUrlsFromCommand,
  NETWORK_COMMAND_PATTERNS,
} from './network-policy.js';
import type { ToolNetworkPolicy } from './network-policy.js';
import type { ToolDescriptor } from '@zhin.js/tool';
import type { TurnIngress } from '../turn/turn-ingress.js';
import { authorizeTurnFileInput } from './turn-file-authority.js';
import { rootPluginId } from '@zhin.js/plugin-runtime';
import type { MemoryEntryScope } from '@zhin.js/ai';
import { memoryWriteApprovalTier, resolveMemoryWriteScope } from '../memory/memory-write-policy.js';
import { hostWriteImpact, type HostProtectedPaths } from './host-config-paths.js';

// ── 输入 / 输出类型 ─────────────────────────────────────────────────

export interface ToolPolicyInput {
  /** 工具名：'read_file'|'edit_file'|'write_file'|'glob'|'list_dir'|'bash'|'web_fetch'|... */
  toolName: string;
  /** 目标路径（文件类工具；已按工具既有行为 expandHome 后传入） */
  filePath?: string;
  /**
   * 未 expandHome 的原始路径，仅供 file-permission-matrix 层使用
   * （旧实现中权限矩阵在 expandHome 之前执行，为保持等价单独透传）。
   */
  rawFilePath?: string;
  /** Workspace root used to resolve and authorize relative file paths. */
  workspaceDir?: string;
  /** 覆盖从 toolName 推导的文件操作类型（edit_file→update，write_file→create） */
  fileOperation?: FileOperation;
  /** bash 命令（exec-policy 与 bash 三层用） */
  command?: string;
  /** 读类工具显式启用 blocked-device-path 层。 */
  devicePathGuard?: boolean;
  commMessage?: Message;
  /** exec policy 用配置 */
  config?: Required<ZhinAgentConfig>;
  /** URL-bearing unattended tool invocation. */
  networkUrl?: string;
  /** Optional generic network constraint supplied by an execution harness. */
  networkPolicy?: ToolNetworkPolicy;
}

export interface ToolPolicyDecision {
  allowed: boolean;
  reason?: string;
  /** 需 Owner/二次确认（gate）；allowed=true 时同样终结执行 */
  needsOwnerApproval?: boolean;
  role?: ToolRequesterRole;
  /** 各层原始结果（FilePermissionResult / DangerousToolDecision / ExecPolicyResult ...） */
  payload?: unknown;
}

export interface ToolPolicyLayerRecord {
  policy: string;
  decision: ToolPolicyDecision;
}

export interface ToolPolicyResult extends ToolPolicyDecision {
  /** 产生终结决策的策略名（全部通过时无） */
  deniedBy?: string;
  /** 已执行层的决策记录 */
  decisions: ReadonlyArray<ToolPolicyLayerRecord>;
}

export type TurnToolPolicyDecision =
  | Readonly<{ status: 'allowed'; input: Readonly<Record<string, unknown>> }>
  | Readonly<{ status: 'denied'; policy: string; reason: string }>
  | Readonly<{
    status: 'approval_required';
    policy: string;
    reason: string;
    input: Readonly<Record<string, unknown>>;
    /** #1250 review: only the bot owner may approve (sensitive files, shell, shared memory; ADR 0056 §2). */
    requiresOwner?: true;
    /** #1250 review: an admin initiator may approve it themselves (allow once). Absent: owner only. */
    adminMayApprove?: true;
    /**
     * #1250 review: the initiator's own confirmation of intent is enough (the approval request is sent
     * with `purpose: 'intent'` and an intent-only answer settles it). Absent: an authorization is needed.
     */
    purpose?: 'intent';
  }>;


export interface TurnToolPolicyInput {
  readonly turn: TurnIngress;
  readonly tool: ToolDescriptor;
  readonly input: Readonly<Record<string, unknown>>;
  /**
   * #1250 review: lower-trust content (web pages, other tool results, group background) already entered
   * this turn. Writes that skip approval for the initiator's own data ask them first instead.
   */
  readonly provenanceTainted?: boolean;
}

/** Generic, execution-domain-neutral policy facade for canonical Turn tools. */
export async function runTurnToolPolicies(input: TurnToolPolicyInput): Promise<TurnToolPolicyDecision> {
  const requesterRole = resolveTurnRequesterRole(input.turn);
  // Defense in depth for #726: also covers tools that reach a turn later (e.g. deferred loads).
  if (isToolAboveTrust(input.tool, resolveTurnTrustLevel(input.turn))) {
    return Object.freeze({
      status: 'denied',
      policy: TRUST_LEVEL_POLICY,
      reason: TRUST_RESTRICTION_REASON,
    });
  }
  if (input.tool.name === 'set_self_profile') {
    const profile = input.turn.ports.selfProfile;
    if (!profile?.write || !profile.peek().writableFields.some(field => field === input.input.field)) {
      return Object.freeze({ status: 'denied', policy: 'capability',
        reason: `Current account does not expose a writable ${String(input.input.field)} field` });
    }
  }
  const networkDecision = checkTurnNetworkPolicy(input);
  if (networkDecision) return networkDecision;
  const fileOperation = input.tool.name === 'set_self_profile' && input.input.field === 'avatar' && input.input.file_path !== undefined
    ? 'read' : resolveTurnFileOperation(input.tool.name);
  let authorizedInput = input.input;
  if (fileOperation) {
    const fileAuthority = await authorizeTurnFileInput(
      input.tool.name,
      input.input,
      input.turn.policy.filesystem?.workspaceRoot,
      input.turn.policy.filesystem?.workingDirectory,
    );
    if (!fileAuthority.allowed) {
      return Object.freeze({ status: 'denied', policy: 'workspace-access', reason: fileAuthority.reason });
    }
    authorizedInput = fileAuthority.input;
    if (fileOperation !== 'read') {
      const denied = protectedPathDenial(input.tool.name, authorizedInput, input.turn.hostProtectedPaths);
      if (denied) return denied;
    }
    const path = stringArgument(authorizedInput, 'path', 'file_path', 'filePath');
    const permission = checkFilePermission(
      toolRequesterRoleToFileRole(requesterRole),
      fileOperation,
      path,
    );
    const decision = turnFilePermissionDecision(permission, 'file-permission-matrix', authorizedInput);
    if (decision) return decision;
    if (input.turn.policy.filesystem?.access === 'read-only' && fileOperation !== 'read') {
      return Object.freeze({
        status: 'denied',
        policy: 'workspace-access',
        reason: `Turn workspace is read-only; ${fileOperation} is not allowed`,
      });
    }
  }
  if (input.tool.name === 'bash') {
    const cwdAuthority = await authorizeTurnFileInput(
      'bash',
      authorizedInput,
      input.turn.policy.filesystem?.workspaceRoot,
      input.turn.policy.filesystem?.workingDirectory,
    );
    if (!cwdAuthority.allowed) {
      return Object.freeze({ status: 'denied', policy: 'workspace-access', reason: cwdAuthority.reason });
    }
    authorizedInput = cwdAuthority.input;
    const protectedDenial = protectedPathDenial('bash', authorizedInput, input.turn.hostProtectedPaths);
    if (protectedDenial) return protectedDenial;
    const command = stringArgument(authorizedInput, 'command');
    if (command) {
      if (input.turn.policy.shell?.preset) {
        const exec = checkUnattendedExecPreset(command, input.turn.policy.shell.preset);
        if (!exec.allowed) {
          return Object.freeze({
            status: 'denied',
            policy: 'exec-policy',
            reason: exec.reason ?? `command denied by ${input.turn.policy.shell.preset} preset`,
          });
        }
      }
      const safety = checkBashCommandSafety(command);
      if (!safety.safe) {
        return Object.freeze({
          status: 'denied',
          policy: 'bash-command-safety',
          reason: safety.reason ?? 'unsafe Bash command',
        });
      }
      // Evaluate ALL hard-deny layers before returning any approval_required decision so an
      // approval on one layer can never bypass a hard-deny on another (e.g. read-only workspace or exec-policy deny).
      let pendingApproval: TurnToolPolicyDecision | undefined;
      for (const path of extractBashReadPaths(command)) {
        const sensitiveRead = checkFilePermission(
          toolRequesterRoleToFileRole(requesterRole),
          'read',
          path,
        );
        const decision = turnFilePermissionDecision(sensitiveRead, 'bash-sensitive-read', authorizedInput);
        if (decision?.status === 'denied') return decision;
        if (decision && !pendingApproval) pendingApproval = decision;
      }
      const permission = checkBashFilePermission(toolRequesterRoleToFileRole(requesterRole), command);
      const decision = turnFilePermissionDecision(permission, 'bash-file-permission', authorizedInput);
      if (decision?.status === 'denied') return decision;
      if (decision && !pendingApproval) pendingApproval = decision;
      if (input.turn.policy.filesystem?.access === 'read-only' && permission.fileOperation !== null && permission.fileOperation !== 'read') {
        return Object.freeze({
          status: 'denied',
          policy: 'workspace-access',
          reason: `Turn workspace is read-only; shell ${permission.fileOperation} is not allowed`,
        });
      }
      if (input.turn.policy.shell?.security) {
        const exec = checkTurnExecPolicy(command, input.turn.policy.shell);
        if (!exec.allowed) {
          if (!exec.needsApproval) {
            return Object.freeze({
              status: 'denied',
              policy: 'exec-policy',
              reason: exec.reason ?? 'shell command denied',
            });
          }
          if (!pendingApproval) {
            pendingApproval = Object.freeze({
              status: 'approval_required',
              policy: 'exec-policy',
              reason: exec.reason ?? 'shell command requires approval',
              input: authorizedInput,
              // Shell authority is the bot owner's (ADR 0056 §2); an admin never approves it.
              requiresOwner: true,
            });
          }
        }
      }
      if (pendingApproval) return pendingApproval;
    }
  }
  const memoryDecision = checkMemoryWriteScope(input, authorizedInput);
  if (memoryDecision) return memoryDecision;
  if (requiresDeclarativeApproval(input.tool)) {
    return Object.freeze({
      status: 'approval_required',
      policy: 'approval',
      reason: `tool approval policy is ${input.tool.requiresApproval}`,
      input: authorizedInput,
      ...(input.tool.requiresApproval !== 'human' && input.tool.tags?.includes(ADMIN_APPROVABLE_TOOL_TAG)
        ? { adminMayApprove: true as const } : {}),
    });
  }
  return Object.freeze({ status: 'allowed', input: authorizedInput });
}

/** `TurnToolPolicyDecision.policy` of the semantic-memory approval tier (#1250). */
export const MEMORY_SCOPE_POLICY = 'memory-scope';

/**
 * Semantic-memory approval tier (#1250). Only the Host's own `memory_upsert` (root-owned) gets it;
 * a plugin tool with the same name keeps the ordinary declarative approval. A write into the
 * initiator's own `user` memory runs without approval in an attended turn; global / platform / session
 * memory is shared with other people (or written by them) and keeps the approval, as does every write
 * from an unattended turn.
 */
function checkMemoryWriteScope(
  input: TurnToolPolicyInput,
  authorizedInput: Readonly<Record<string, unknown>>,
): TurnToolPolicyDecision | undefined {
  if (input.tool.name !== NATIVE_MEMORY_WRITE_TOOL || input.tool.owner !== rootPluginId()) return undefined;
  if (input.tool.requiresApproval !== 'on-risk') return undefined;
  let scope: MemoryEntryScope;
  try {
    scope = resolveMemoryWriteScope(authorizedInput.scope, resolveTurnTrustLevel(input.turn));
  } catch (error) {
    return Object.freeze({ status: 'denied', policy: MEMORY_SCOPE_POLICY, reason: (error as Error).message });
  }
  // An unattended turn (scheduled task, background event) has nobody present who asked for the write.
  if (memoryWriteApprovalTier(scope) === 'personal' && !input.turn.policy.unattended) {
    // #1250 review: after external content, in a merged turn or in an ambient turn the write may not be
    // what the initiator asked for (memory poisoning): the initiator confirms it first, like the provenance gate.
    const unsure = input.provenanceTainted === true ? 'external content entered this turn'
      : input.turn.policy.merge ? 'this turn answers several people at once'
        : isAmbientTurn(input.turn) ? 'nobody addressed the bot in this turn' : undefined;
    if (!unsure) return Object.freeze({ status: 'allowed', input: authorizedInput });
    return Object.freeze({
      status: 'approval_required',
      policy: MEMORY_SCOPE_POLICY,
      reason: `writes the initiator's own user memory, but ${unsure}; the initiator confirms the write first`,
      input: authorizedInput,
      purpose: 'intent',
      adminMayApprove: true,
    });
  }
  const shared = scope === 'global' || scope === 'platform';
  return Object.freeze({
    status: 'approval_required',
    policy: MEMORY_SCOPE_POLICY,
    reason: `writes ${scope} memory, which other people share; only the initiator's own user memory is written without approval`,
    input: authorizedInput,
    // ADR 0056 §2: global / platform memory is the bot owner's; session memory may be approved by an admin.
    ...(shared ? { requiresOwner: true as const } : { adminMayApprove: true as const }),
  });
}

const NATIVE_MEMORY_WRITE_TOOL = 'memory_upsert';

function requiresDeclarativeApproval(tool: ToolDescriptor): boolean {
  if (tool.requiresApproval === 'never') return false;
  if (tool.requiresApproval === 'always' || tool.requiresApproval === 'once' || tool.requiresApproval === 'human') return true;
  if (hasCanonicalRiskPolicy(tool.name)) return false;
  // #1250 b33: under the default `on-risk`, a tool its author declared read-only needs no approval.
  return !readOnlyDeclarationApplies(tool);
}

/**
 * #1250 b33: whether a tool's `readOnly: true` declaration counts. It only relaxes the declarative
 * approval of an `on-risk` tool; every other layer (role / trust filtering, ExecPolicy, FilePolicy,
 * network allowlist, hard gate) still runs. Ignored for built-in tools that write files, run commands or
 * message other conversations, for high-risk categories (shell / outbound / config / schedule) and for
 * tools declared `risk: 'dangerous'`.
 */
export function readOnlyDeclarationApplies(
  tool: Pick<ToolDescriptor, 'name' | 'readOnly' | 'tags' | 'risk' | 'riskCategory'>,
): boolean {
  if (tool.readOnly !== true) return false;
  if (tool.risk === 'dangerous') return false;
  // b33 review: a risk category (member / publish / funds / identity) contradicts a read-only declaration.
  if (tool.riskCategory !== undefined) return false;
  // b33 review: spelling variants and possible homoglyphs of a side-effect name never earn the relaxation.
  if (hasNonAsciiToolName(tool.name) || isBuiltinSideEffectToolName(tool.name)) return false;
  // #1250 review: the pre-#1250 category rule (`nameHighRiskCategory`), not `classifyHighRiskAction`: the
  // read exception that lets a config / schedule read skip the provenance confirmation must not also
  // relieve it of this declarative approval (the readOnly declaration is what is being judged here).
  return toolNameSpellings(tool.name).every(name => nameHighRiskCategory({ name, ...(tool.tags ? { tags: tool.tags } : {}) }) === undefined);
}

/**
 * #1250 b33: how an unattended turn (scheduled task, background event) treats a call of `tool` before
 * its arguments are known. `human`: never runs unattended (fresh human approval or the hard gate);
 * `approval`: needs an approval, which only the automatic reviewer can give unattended
 * (`execApprovalMode: auto`); `none`: needs no approval by declaration (argument-dependent policies such
 * as ExecPolicy or FilePolicy can still ask or deny at call time).
 */
export function unattendedApprovalNeed(tool: ToolDescriptor): 'none' | 'approval' | 'human' {
  if (tool.requiresApproval === 'human' || tool.risk === 'dangerous') return 'human';
  return requiresDeclarativeApproval(tool) ? 'approval' : 'none';
}

/**
 * Canonical tools reach this point only after their concrete network, file, or
 * shell operation passed the dedicated policy layers above. Unknown plugin
 * tools remain fail-closed under the default `on-risk` declaration.
 */
function hasCanonicalRiskPolicy(toolName: string): boolean {
  return toolName === 'bash'
    || toolName === 'web_fetch'
    || toolName === 'web_search'
    || resolveTurnFileOperation(toolName) !== undefined;
}

function checkTurnNetworkPolicy(input: TurnToolPolicyInput): TurnToolPolicyDecision | undefined {
  const command = input.tool.name === 'bash' ? stringArgument(input.input, 'command') : undefined;
  const isNetworkCommand = Boolean(command && NETWORK_COMMAND_PATTERNS.some((pattern) => pattern.test(command)));
  const isNetworkTool = NETWORK_TOOL_NAMES.has(input.tool.name);
  if (!isNetworkCommand && !isNetworkTool) return undefined;

  const policy = input.turn.policy.network;
  if (!policy?.enabled) {
    return Object.freeze({
      status: 'denied',
      policy: 'network-access',
      reason: NETWORK_DISABLED_REASON,
    });
  }

  const urls = input.tool.name === 'web_fetch'
    ? [stringArgument(input.input, 'url')].filter((value): value is string => Boolean(value))
    : command
      ? extractUrlsFromCommand(command)
      : [];
  if ((input.tool.name === 'web_fetch' || isNetworkCommand) && urls.length === 0) {
    return Object.freeze({
      status: 'denied',
      policy: 'network-access',
      reason: 'Network access requires a verifiable absolute URL',
    });
  }
  for (const url of urls) {
    const decision = checkUrlNetworkAccess(url, {
      httpsOnly: policy.httpsOnly,
      allowedDomains: [...(policy.allowedDomains ?? [])],
    });
    if (!decision.allowed) {
      return Object.freeze({
        status: 'denied',
        policy: 'network-access',
        reason: decision.reason ?? 'Network target denied',
      });
    }
  }
  return undefined;
}

function turnFilePermissionDecision(
  permission: FilePermissionResult,
  policy: string,
  input: Readonly<Record<string, unknown>>,
): TurnToolPolicyDecision | undefined {
  if (!permission.allowed) {
    return Object.freeze({
      status: 'denied',
      policy,
      reason: permission.reason ?? `file ${permission.operation} denied`,
    });
  }
  if (permission.needsConfirmation || permission.needsOwnerConfirmation) {
    return Object.freeze({
      status: 'approval_required',
      policy,
      reason: permission.reason ?? `file ${permission.operation} requires approval`,
      input,
      // Sensitive files are the bot owner's (ADR 0056 §2): an admin never approves them for themselves.
      requiresOwner: true,
    });
  }
  return undefined;
}

/** #1030 list A (node_modules, lockfiles, host-declared files): no role may write, no approval card. */
function protectedPathDenial(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  paths: HostProtectedPaths | undefined,
): TurnToolPolicyDecision | undefined {
  const impact = hostWriteImpact(toolName, input, paths);
  if (impact?.level !== 'deny') return undefined;
  return Object.freeze({
    status: 'denied',
    policy: 'host-protected-path',
    reason: `${impact.target} is maintained by the package manager / host; you cannot write it`,
  });
}

function resolveTurnFileOperation(toolName: string): FileOperation | undefined {
  if (toolName === 'write_file') return 'create';
  if (toolName === 'edit_file') return 'update';
  if (toolName === 'read_file' || toolName === 'upload_image' || toolName === 'list_dir' || toolName === 'glob'
    || toolName === 'grep') return 'read';
  return undefined;
}

function resolveTurnRequesterRole(turn: TurnIngress): ToolRequesterRole {
  if (turn.principal.roles.includes('owner')) return 'owner';
  if (turn.principal.roles.includes('trusted')) return 'trusted';
  return 'other';
}

function stringArgument(
  input: Readonly<Record<string, unknown>>,
  ...names: readonly string[]
): string | undefined {
  for (const name of names) {
    const value = input[name];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

// ── 声明式策略表 ────────────────────────────────────────────────────

export interface ToolPolicyLayer {
  name: string;
  priority: number;
  applies(input: ToolPolicyInput): boolean;
  check(input: ToolPolicyInput, prior: ReadonlyArray<ToolPolicyLayerRecord>): ToolPolicyDecision;
}

const FILE_TOOL_NAMES = new Set(['read_file', 'list_dir', 'glob', 'grep', 'write_file', 'edit_file']);
const DANGEROUS_TOOL_NAMES = new Set(['write_file', 'edit_file', 'web_fetch']);
const WRITE_OPERATIONS = new Set<FileOperation>(['create', 'update', 'delete']);

/** 解析文件操作类型：显式 fileOperation 优先，其次按 toolName 推导（仅写类工具） */
function resolveFileOperation(input: ToolPolicyInput): FileOperation | undefined {
  if (input.fileOperation) return input.fileOperation;
  if (input.toolName === 'edit_file') return 'update';
  if (input.toolName === 'write_file') return 'create';
  return undefined;
}

/** 是否为文件写类调用（memory/device/workspace 层的生效条件） */
function isWriteAccess(input: ToolPolicyInput): boolean {
  const op = resolveFileOperation(input);
  return Boolean(input.filePath) && op !== undefined && WRITE_OPERATIONS.has(op);
}

function fromDangerousDecision(d: DangerousToolDecision): ToolPolicyDecision {
  return {
    allowed: d.allowed,
    reason: d.reason,
    needsOwnerApproval: d.needsOwnerApproval,
    role: d.role,
    payload: d,
  };
}

/** 是否为 checkMemoryWritePath 已放行的记忆写路径（session 任意；global/platform 仅 master） */
function isPermittedMemoryToolWrite(input: ToolPolicyInput): boolean {
  const filePath = input.rawFilePath ?? input.filePath;
  if (!filePath || !isWriteAccess(input)) return false;
  const decision = checkMemoryWritePath(filePath, input.commMessage, input.workspaceDir);
  return decision.scope !== 'none' && decision.allowed;
}

function sortByPriority(layers: ToolPolicyLayer[]): ToolPolicyLayer[] {
  return layers.sort((a, b) => a.priority - b.priority);
}

const TOOL_POLICIES: ToolPolicyLayer[] = sortByPriority([
  {
    name: 'network-access',
    priority: 5,
    applies: (input) => Boolean(input.networkPolicy && input.networkUrl),
    check: (input) => {
      const result = checkUrlNetworkAccess(input.networkUrl!, {
        httpsOnly: input.networkPolicy!.httpsOnly,
        allowedDomains: [...(input.networkPolicy!.allowedDomains ?? [])],
      });
      return { allowed: result.allowed, reason: result.reason, payload: result };
    },
  },
  {
    name: 'role-gate',
    priority: 10,
    applies: (input) => FILE_TOOL_NAMES.has(input.toolName),
    check: (input) => {
      // 与 checkMemoryWritePath 对齐：会话记忆写对任意角色放行（避免矩阵/危险工具层先拒）
      if (isPermittedMemoryToolWrite(input)) {
        const role = input.commMessage
          ? resolveToolRequesterRole(input.commMessage)
          : 'unknown';
        return { allowed: true, role };
      }
      return fromDangerousDecision(checkFileToolAccess(input.toolName as FileToolName, input.commMessage));
    },
  },
  {
    name: 'bash-command-safety',
    priority: 15,
    applies: (input) => input.toolName === 'bash' && Boolean(input.command),
    check: (input) => {
      const safety = checkBashCommandSafety(input.command!);
      return { allowed: safety.safe, reason: safety.reason, payload: safety };
    },
  },
  {
    name: 'dangerous-tool-approval',
    priority: 20,
    applies: (input) => DANGEROUS_TOOL_NAMES.has(input.toolName),
    check: (input) => {
      if (isPermittedMemoryToolWrite(input)) {
        const role = input.commMessage
          ? resolveToolRequesterRole(input.commMessage)
          : 'unknown';
        return { allowed: true, role };
      }
      return fromDangerousDecision(
        checkDangerousToolAccess(input.toolName as 'write_file' | 'edit_file' | 'web_fetch', input.commMessage),
      );
    },
  },
  {
    name: 'bash-sensitive-read',
    priority: 25,
    applies: (input) => input.toolName === 'bash' && Boolean(input.command),
    check: (input) => fromDangerousDecision(
      checkBashSensitiveReadAccess(input.command!, input.commMessage, input.workspaceDir),
    ),
  },
  {
    name: 'file-permission-matrix',
    priority: 30,
    applies: (input) => resolveFileOperation(input) !== undefined,
    check: (input, prior) => {
      const operation = resolveFileOperation(input)!;
      const roleGate = prior.find((r) => r.policy === 'role-gate');
      const requesterRole: ToolRequesterRole = roleGate?.decision.role ?? 'unknown';
      if (isPermittedMemoryToolWrite(input)) {
        return {
          allowed: true,
          role: requesterRole,
          payload: {
            allowed: true,
            role: toolRequesterRoleToFileRole(requesterRole),
            operation,
          } satisfies FilePermissionResult,
        };
      }
      const fileRole = toolRequesterRoleToFileRole(requesterRole);
      const permResult = checkFilePermission(fileRole, operation, input.rawFilePath ?? input.filePath);
      return {
        allowed: permResult.allowed,
        reason: permResult.reason,
        needsOwnerApproval:
          permResult.allowed && (permResult.needsConfirmation === true || permResult.needsOwnerConfirmation === true)
            ? true
            : undefined,
        role: requesterRole,
        payload: permResult,
      };
    },
  },
  {
    name: 'bash-file-permission',
    priority: 35,
    applies: (input) => input.toolName === 'bash' && Boolean(input.command),
    check: (input) => {
      const requesterRole: ToolRequesterRole =
        input.commMessage
          ? resolveToolRequesterRole(input.commMessage)
          : 'unknown';
      const role = toolRequesterRoleToFileRole(requesterRole);
      const permResult = checkBashFilePermission(role, input.command!);
      return {
        allowed: permResult.allowed,
        reason: permResult.reason,
        needsOwnerApproval:
          permResult.allowed && (permResult.needsConfirmation === true || permResult.needsOwnerConfirmation === true)
            ? true
            : undefined,
        role: requesterRole,
        payload: permResult,
      };
    },
  },
  {
    name: 'memory-write-path',
    priority: 40,
    applies: (input) => isWriteAccess(input),
    check: (input) => {
      const d = checkMemoryWritePath(input.filePath!, input.commMessage, input.workspaceDir);
      return { allowed: d.allowed, reason: d.reason, payload: d };
    },
  },
  {
    name: 'sensitive-path',
    priority: 50,
    applies: (input) => Boolean(input.filePath),
    check: (input) =>
      fromDangerousDecision(
        checkSensitiveFilePathAccess(
          input.toolName as FileToolName,
          input.filePath!,
          input.commMessage,
          input.workspaceDir,
        ),
      ),
  },
  {
    name: 'blocked-device-path',
    priority: 60,
    applies: (input) => Boolean(input.filePath) && (isWriteAccess(input) || input.devicePathGuard === true),
    check: (input) => {
      if (!isBlockedDevicePath(input.filePath!)) return { allowed: true };
      // 写类措辞与 read_file 读类措辞分别对齐各自旧链文案
      const reason = isWriteAccess(input)
        ? `禁止访问设备路径: ${input.filePath!}`
        : `禁止读取设备文件 ${input.filePath!}（会导致进程挂起或注入攻击）`;
      return { allowed: false, reason };
    },
  },
  {
    name: 'workspace-access',
    priority: 70,
    applies: (input) => isWriteAccess(input),
    check: (input) => {
      const d = checkFileAccess(input.filePath!);
      return { allowed: d.allowed, reason: d.reason, payload: d };
    },
  },
  {
    name: 'exec-policy',
    priority: 80,
    applies: (input) => Boolean(input.command) && Boolean(input.config),
    check: (input) => {
      const r = checkExecPolicyWithOptions(input.config!, input.command!);
      return { allowed: r.allowed, reason: r.reason, needsOwnerApproval: r.needsApproval || undefined, payload: r };
    },
  },
]);

// ── 执行入口 ────────────────────────────────────────────────────────

/**
 * 依 priority 顺序执行适用的策略层；
 * 第一个 `!allowed` 或 `needsOwnerApproval` 的决策即短路返回（deny 优先）。
 */
export function runToolPolicies(input: ToolPolicyInput): ToolPolicyResult {
  const decisions: ToolPolicyLayerRecord[] = [];
  for (const layer of TOOL_POLICIES) {
    if (!layer.applies(input)) continue;
    const decision = layer.check(input, decisions);
    decisions.push({ policy: layer.name, decision });
    if (!decision.allowed || decision.needsOwnerApproval) {
      return { ...decision, deniedBy: layer.name, decisions };
    }
  }
  return { allowed: true, decisions };
}

// ── 结果映射（复刻各工具既有对外文案） ──────────────────────────────

/**
 * 把门面结果映射为工具应返回的字符串；全部通过时返回 null（工具继续执行）。
 * 文案与各工具迁移前逐层手写的返回严格一致。
 */
export function toolPolicyResultToMessage(result: ToolPolicyResult, toolName = ''): string | null {
  if (result.allowed && !result.needsOwnerApproval) return null;
  switch (result.deniedBy) {
    case 'file-permission-matrix':
    case 'bash-file-permission':
      // 覆盖拒绝与 needsConfirmation/needsOwnerConfirmation 两种 gate 文案
      return formatFilePermissionMessage(result.payload as FilePermissionResult, toolName);
    case 'memory-write-path':
      return `Error: ${result.reason}`;
    case 'blocked-device-path':
      return `Error: ${result.reason}`;
    case 'workspace-access':
      return `ZHIN_NEEDS_OWNER:\n${result.reason!}\n\n（文件访问策略拒绝；仅 Owner 确认后在受控环境可重试或调整策略。）`;
    case 'exec-policy':
      return result.needsOwnerApproval
        ? `ZHIN_NEEDS_OWNER:\n${result.reason ?? '该命令需要 Owner 确认。'}`
        : `Error: ${result.reason ?? '该命令已被拒绝。'}`;
    default: {
      // role-gate / dangerous-tool-approval / sensitive-path：统一走 DangerousToolDecision 文案
      const decision: DangerousToolDecision = {
        allowed: result.allowed,
        reason: result.reason,
        needsOwnerApproval: result.needsOwnerApproval,
        role: result.role ?? 'unknown',
      };
      return result.needsOwnerApproval ? toOwnerSignal(decision) : toDenyError(decision);
    }
  }
}
