import type {
  ConsoleAgentRuntime,
} from '@zhin.js/http';
import { tokenId, type RuntimeSnapshot, type SnapshotReader, type TokenId } from '@zhin.js/kernel';
import type { ScheduleExecutionHistoryPort } from '@zhin.js/agent/runtime';
import type { BoardEntry, EngagementEvent, EngagementSummary } from '@zhin.js/harness';
import type { VenueDefinition } from '@zhin.js/core';
import type { ConsoleMcpConnectTestResult } from '@zhin.js/console';

/**
 * 新 Runtime 的 agent 门面。Session tree 仍由独立服务端口提供；Agent 本体只从
 * 当前 generation snapshot 的 agentHostToken 解析。模块按请求惰性加载，agent
 * 未安装/未 init 时降级（@zhin.js/http 返回 503 / 空列表 + note）。
 */
const defaultAgentHostToken = Object.freeze({ id: tokenId('zhin.host.agent') });

let agentModule: {
  agentHostToken?: { readonly id: TokenId };
} | null | undefined;

type AgentConsoleModule = NonNullable<typeof agentModule>;

/**
 * Resolves the Console's token module. Returns null when the Agent package is
 * absent.
 */
export async function loadAgentConsoleModule(
  importAgent: () => Promise<{ agentHostToken: { readonly id: TokenId } }>,
): Promise<AgentConsoleModule | null> {
  try {
    const { agentHostToken } = await importAgent();
    return { agentHostToken };
  } catch {
    return null;
  }
}

let agentModuleReady: Promise<AgentConsoleModule | null> | undefined;

function getAgentConsoleModule(): Promise<AgentConsoleModule | null> {
  return (agentModuleReady ??= loadAgentConsoleModule(
    () => import('@zhin.js/agent/runtime'),
  ).then(module => {
    agentModule = module;
    return module;
  }));
}

function currentAgentHostToken(): { readonly id: TokenId } | undefined {
  if (agentModule === null) return undefined;
  return agentModule?.agentHostToken ?? defaultAgentHostToken;
}

export type AgentIntrospection = {
  listTools(): readonly { name: string; hidden?: boolean; description?: string }[];
  listMcpServers(): readonly {
    name: string;
    connected: boolean;
    toolCount: number;
    /** Classified, redacted reason of the last failed connect (Agent ≥ #1250). */
    lastError?: Readonly<{ category: string; message: string; exitCode?: number; at: number }>;
  }[];
  /** Throw-away connect to a configured server (Agent ≥ #1250 batch 28); `undefined` for an unknown name. */
  testMcpServer?(name: string): Promise<ConsoleMcpConnectTestResult | undefined>;
};

export function resolveGenerationAgentIntrospection(
  snapshot: RuntimeSnapshot | undefined,
  token: { readonly id: TokenId } | undefined,
): AgentIntrospection | null {
  if (!snapshot || !token) return null;
  const host = snapshot.resources.get(snapshot.root)?.get(token.id) as {
    introspection?: AgentIntrospection;
  } | undefined;
  return host?.introspection ?? null;
}

export type AgentConsolePort = {
  readonly sessionTree: ConsoleAgentRuntime['sessionTree'];
  readonly assistant: AssistantRuntime | null;
  readonly scheduleExecutions?: ScheduleExecutionHistoryPort;
  listBindings(): readonly {
    name: string;
    providerAlias: string;
    model: string;
    nickname?: string;
  }[];
  readonly trace: {
    list(
      sessionKey: string,
      options?: Readonly<{ afterSequence?: number; limit?: number }>,
    ): {
      readonly sessionKey: string;
      readonly events: readonly Record<string, unknown>[];
      readonly latestSequence: number;
      readonly activeTurnIds: readonly string[];
    };
  };
  readonly cancelSession?: (sessionKey: string) => boolean;
  readonly engagements?: {
    list(limit?: number): Promise<readonly EngagementSummary[]>;
    get(id: string): Promise<Readonly<{
      summary: EngagementSummary;
      events: readonly EngagementEvent[];
      board: readonly BoardEntry[];
    }> | null>;
  };
  readonly venues?: {
    list(): readonly VenueDefinition[];
  };
};

/**
 * Resolves the Agent Console port from the root generation resource.
 */
export function resolveGenerationAgentConsole(
  snapshot: RuntimeSnapshot | undefined,
  agentToken: { readonly id: TokenId } | undefined,
): AgentConsolePort | null {
  if (!snapshot || !agentToken) return null;
  const rootResources = snapshot.resources.get(snapshot.root);
  const agentConsole = (rootResources?.get(agentToken.id) as { console?: object } | undefined)?.console;
  if (!agentConsole) return null;
  return Object.freeze(Object.defineProperties({}, Object.getOwnPropertyDescriptors(agentConsole))) as AgentConsolePort;
}

export function resolveCurrentAgentIntrospection(
  snapshot: RuntimeSnapshot | undefined,
): AgentIntrospection | null {
  return resolveGenerationAgentIntrospection(snapshot, currentAgentHostToken());
}

export function resolveCurrentAgentConsole(
  snapshot: RuntimeSnapshot | undefined,
): AgentConsolePort | null {
  return resolveGenerationAgentConsole(
    snapshot,
    currentAgentHostToken(),
  );
}

export function acquireGenerationAgentConsole(snapshots?: SnapshotReader): {
  readonly value: AgentConsolePort | null;
  release(): void;
} | null {
  if (!snapshots) return null;
  try {
    const lease = snapshots.acquire();
    return {
      value: resolveCurrentAgentConsole(lease.value),
      release: () => lease.release(),
    };
  } catch {
    return null;
  }
}

/** Runs `operation` on the request generation's Agent Console; `undefined` when there is none. */
export async function withGenerationAgentConsole<T>(
  snapshots: SnapshotReader | undefined,
  operation: (value: AgentConsolePort) => Promise<T>,
): Promise<T | undefined> {
  if (agentModule === undefined) {
    await getAgentConsoleModule();
  }
  const lease = acquireGenerationAgentConsole(snapshots);
  if (!lease?.value) {
    lease?.release();
    return undefined;
  }
  try {
    return await operation(lease.value);
  } finally {
    lease.release();
  }
}

type AssistantRuntime = {
  readonly events: {
    isEnabled(): boolean;
    handle(body: unknown): Promise<{ ok: boolean; deduped?: boolean; error?: string }>;
  };
  readonly jobs: {
    list(): Promise<Record<string, unknown>[]>;
    add(job: Record<string, unknown>): Promise<Record<string, unknown>>;
    remove(id: string): Promise<boolean>;
    pause(id: string): Promise<boolean>;
    resume(id: string): Promise<boolean>;
    unschedulable?(): readonly { jobId: string; label?: string; reason: string; since: number }[];
    defaultImNotify?(): unknown;
    /** #1250 b52: Agents a job may run on; absent on older Agent packages. */
    agents?(): readonly string[];
    /** #1250 b52: sets or clears a job's Agent; `null` = no such job. */
    setAgent?(id: string, agent: string | undefined): Promise<Record<string, unknown> | null>;
    /** #1250 b90: changes a job's schedule, label, enabled state, action or notify; `null` = no such job. */
    update?(id: string, update: {
      schedule?: Record<string, unknown>;
      label?: string | null;
      enabled?: boolean;
      actionKind?: 'agent' | 'template' | 'tool' | 'webhook';
      prompt?: string;
      agent?: string | null;
      tools?: readonly string[];
      template?: string;
      tool?: string;
      toolArgs?: Record<string, unknown>;
      webhook?: { url: string; method?: 'GET' | 'POST' | 'PUT'; headers?: Record<string, string>; body?: string };
      notify?: unknown;
    }): Promise<Record<string, unknown> | null>;
    /** Triggers an immediate one-off run of a job without disturbing its recurring schedule. */
    runNow?(id: string): Promise<{ ok: boolean; runId?: string; error?: string }>;
    /** Executes a non-mutating, non-delivering dry-run preview of a job. */
    dryRun?(id: string): Promise<{
      ok: boolean;
      dryRun: true;
      text?: string;
      status?: string;
      error?: string;
      toolCalls?: readonly string[];
      unattendedApproval?: unknown;
      previewOnly?: boolean;
      durationMs?: number;
      deliveryPreview?: {
        channel: string;
        target?: string;
        wouldSend: false;
      };
    }>;
  };
};

/**
 * Why the request generation has no Agent Console (#1250): the Agent package is missing, or it is
 * installed but no Agent runs (AI not enabled). `undefined` when an Agent Console is available.
 */
export async function agentConsoleDisabledReason(
  snapshots: SnapshotReader | undefined,
): Promise<'agent-not-installed' | 'agent-disabled' | undefined> {
  if (await getAgentConsoleModule() === null) return 'agent-not-installed';
  const lease = acquireGenerationAgentConsole(snapshots);
  try {
    return lease?.value ? undefined : 'agent-disabled';
  } finally {
    lease?.release();
  }
}
