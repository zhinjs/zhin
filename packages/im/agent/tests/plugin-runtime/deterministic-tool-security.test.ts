import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SnapshotStore,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type CapabilitySlot,
  type RuntimeSnapshot,
  type SnapshotState,
} from '@zhin.js/kernel';
import { PermissionHost, permissionHostToken } from '@zhin.js/permission';
import { ToolIndex, defineAgentTool, toolFeatureId } from '@zhin.js/tool';
import { AgentIndex, agentFeatureId } from '../../src/feature/agent/index.js';
import { McpIndex, mcpFeatureId } from '../../src/feature/mcp/index.js';
import { SkillIndex, skillFeatureId } from '@zhin.js/skill';
import { PromptSectionIndex, promptSectionFeatureId } from '../../src/feature/prompt-section/index.js';
import {
  AgentRuntime,
  AgentTurnCoordinator,
  turnJournalStoreToken,
} from '../../src/plugin-runtime/index.js';
import { createAssistantScheduleRuntime } from '../../src/plugin-runtime/host/assistant-runtime.js';
import { AgentBindingRegistry } from '../../src/config/agent-binding-registry.js';
import { DEFAULT_CONFIG } from '../../src/config/index.js';

const tempDirs: string[] = [];
const disposers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function createRuntimeWithTools(slots: readonly CapabilitySlot[]) {
  const root = rootPluginId();
  const journal = {
    append: () => undefined,
    replay: async () => [],
    listRuns: async () => [],
  };
  const base: SnapshotState = {
    root,
    tree: new Map([
      [root, { id: root, instanceKey: 'root', packageName: '@test/root', packageRoot: '/project', children: [] }],
    ]),
    config: new Map([[root, {}]]),
    resources: new Map([[root, new Map<string, unknown>([
      [permissionHostToken.id, new PermissionHost()],
      [turnJournalStoreToken.id, journal],
    ])]]),
    capabilities: new Map(slots.map((slot) => [slot.id, slot])),
    projections: new Map(),
  };
  const view = createSnapshotView(1, base);
  const mcp = await McpIndex.create([], view, new AbortController().signal);
  await mcp.start(new AbortController().signal);
  const snapshot: RuntimeSnapshot = createSnapshotView(1, {
    ...base,
    projections: new Map([
      [toolFeatureId, new ToolIndex(slots, view)],
      [skillFeatureId, new SkillIndex([], view)],
      [agentFeatureId, new AgentIndex([], view)],
      [mcpFeatureId, mcp],
      [promptSectionFeatureId, new PromptSectionIndex([], view)],
    ]),
  });
  const store = new SnapshotStore(snapshot);
  const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
  runtime.attach(store);
  disposers.push(async () => {
    await mcp.stop();
    await store.close();
  });
  return { root, runtime };
}

describe('deterministic-tool schedule execution security', () => {
  it('applies schedule execution profile, allowedTools, security preset, and unattended forbidden tools in invokeToolDirect', async () => {
    const root = rootPluginId();
    const workspaceRoot = mkdtempSync(join(tmpdir(), 'zhin-det-tool-sec-'));
    tempDirs.push(workspaceRoot);

    const safeTool = createCapabilitySlot({
      owner: root,
      feature: toolFeatureId,
      localName: 'weather',
      source: '/tools/weather/index.ts',
      definition: defineAgentTool<{ city: string }>({
        description: 'Get weather',
        requiresApproval: 'never',
        execute: (input) => ({ city: input.city, ok: true }),
      }),
    });
    const approvalTool = createCapabilitySlot({
      owner: root,
      feature: toolFeatureId,
      localName: 'deploy',
      source: '/tools/deploy/index.ts',
      definition: defineAgentTool<Record<string, unknown>>({
        description: 'Requires approval',
        requiresApproval: 'always',
        execute: () => 'deployed',
      }),
    });
    const bashTool = createCapabilitySlot({
      owner: root,
      feature: toolFeatureId,
      localName: 'bash',
      source: '/tools/bash/index.ts',
      definition: defineAgentTool<{ command: string }>({
        description: 'Run command',
        requiresApproval: 'never',
        execute: (input) => input.command,
      }),
    });
    const trustedTool = createCapabilitySlot({
      owner: root,
      feature: toolFeatureId,
      localName: 'trusted_action',
      source: '/tools/trusted_action/index.ts',
      definition: defineAgentTool<Record<string, unknown>>({
        description: 'Trusted role required',
        permissions: ['role(trusted)'],
        requiresApproval: 'never',
        execute: () => 'trusted-ok',
      }),
    });
    const forbiddenTool = createCapabilitySlot({
      owner: root,
      feature: toolFeatureId,
      localName: 'discover',
      source: '/tools/discover/index.ts',
      definition: defineAgentTool<Record<string, unknown>>({
        description: 'Forbidden in unattended schedules',
        requiresApproval: 'never',
        execute: () => 'should-not-run',
      }),
    });

    const { runtime } = await createRuntimeWithTools([safeTool, approvalTool, bashTool, trustedTool, forbiddenTool]);

    // 1. Safe tool runs when allowed
    const okRes = await runtime.invokeToolDirect(root, 'weather', { city: 'Beijing' }, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
      security: { execPreset: 'readonly', allowedDomains: [] },
      allowedTools: ['weather'],
    });
    expect(okRes).toEqual({ ok: true, output: { city: 'Beijing', ok: true } });

    // 2. Disallowed by allowedTools list
    const disallowedRes = await runtime.invokeToolDirect(root, 'trusted_action', {}, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
      allowedTools: ['weather'],
    });
    expect(disallowedRes.ok).toBe(false);
    expect(disallowedRes.error).toContain('允许执行列表');

    // 3. Unattended forbidden tool blocked by schedule capability plan
    const forbiddenRes = await runtime.invokeToolDirect(root, 'discover', {}, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
    });
    expect(forbiddenRes.ok).toBe(false);
    expect(forbiddenRes.error).toContain('不可用');

    // 4. Approval policy denies requiresApproval tool without unattendedReview
    const approvalDenied = await runtime.invokeToolDirect(root, 'deploy', {}, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
    });
    expect(approvalDenied.ok).toBe(false);
    expect(approvalDenied.error).toContain('策略拒绝');

    // 5. Security execPreset 'readonly' rejects non-readonly shell command
    const readonlyDenied = await runtime.invokeToolDirect(root, 'bash', { command: 'rm -rf /tmp/foo' }, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
      security: { execPreset: 'readonly', allowedDomains: [] },
    });
    expect(readonlyDenied.ok).toBe(false);
    expect(readonlyDenied.error).toContain('策略拒绝');

    // 6. Role-protected tool works for trusted role and is denied when roles are revoked ([])
    const trustedOk = await runtime.invokeToolDirect(root, 'trusted_action', {}, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: ['trusted'] },
    });
    expect(trustedOk).toEqual({ ok: true, output: 'trusted-ok' });

    const revokedDenied = await runtime.invokeToolDirect(root, 'trusted_action', {}, {
      jobId: 'job-1',
      workspaceRoot,
      createdBy: { userId: 'u1', roles: [] },
    });
    expect(revokedDenied.ok).toBe(false);
    expect(revokedDenied.error).toContain('不可用');
  });

  it('assistant-runtime invokeTool refreshes currentSenderRoles and demotes creator before invokeToolDirect', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'zhin-sched-sec-host-'));
    tempDirs.push(projectRoot);

    const invokeToolDirect = vi.fn(async () => ({ ok: true, output: 'done' }));
    const execute = vi.fn(async () => ({
      status: 'completed' as const,
      output: [],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    }));
    const invokeCalls = invokeToolDirect.mock.calls as unknown[][];
    const agent = {
      config: {
        ...DEFAULT_CONFIG,
        schedule: { security: { execPreset: 'readonly' as const, allowedDomains: ['api.example.com'] } },
      },
      hostMailbox: new Proxy(
        {
          admit: vi.fn(async () => ({
            kind: 'run',
            signal: new AbortController().signal,
            mail: { id: 'm1' },
            batch: [],
            harness: { remaining: () => ({ modelCalls: 0 }), charge: async () => undefined },
            release: async () => undefined,
          })),
          settle: vi.fn(async () => undefined),
          complete: vi.fn(async () => undefined),
        },
        { get: (target, key) => (target as Record<PropertyKey, unknown>)[key] ?? (async () => undefined) },
      ),
      getControlPlane: () => undefined,
      getDecisionEvents: () => undefined,
      getEventEmitter: () => ({ dispatch: async () => undefined }),
    };
    const service = { getBindingRegistry: () => new AgentBindingRegistry({ zhin: {} }) };
    let currentSenderRole: 'owner' | 'member' = 'owner';
    const im = {
      permissionHost: {
        currentSenderRoles: () => (
          currentSenderRole === 'owner'
            ? { chatRole: 'owner' as const, chatRoleLevels: { owner: 'global' as const } }
            : {}
        ),
      },
    };
    const schedule = createAssistantScheduleRuntime(
      agent as never,
      service as never,
      { execute, invokeToolDirect } as never,
      im as never,
      projectRoot,
      { enabled: true } as never,
      { record: () => undefined } as never,
    );
    disposers.push(schedule.dispose);
    await schedule.start();

    const jobs = schedule.assistantRuntime!.jobs;
    await jobs.add({
      id: 'det-tool-job',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'tool', tool: 'weather', args: { city: 'Shanghai' } },
      createdBy: {
        userId: 'u-owner',
        name: 'Alice',
        roles: ['owner'],
        chat: {
          endpointId: 'bot1',
          conversation: { endpoint: { adapter: 'icqq', id: 'bot1' }, kind: 'group', id: 'g1' },
        },
      },
      executionPlan: { prompt: '', tools: ['weather'], confirmed: true },
      notify: { channel: 'silent' },
    });

    // While creator is still owner, demoteScheduleCreator yields ['trusted']
    await jobs.runNow('det-tool-job');
    await vi.waitFor(() => expect(invokeCalls).toHaveLength(1), { timeout: 5000 });
    expect(invokeCalls[0]![1]).toBe('weather');
    expect(invokeCalls[0]![3]).toMatchObject({
      jobId: 'det-tool-job',
      createdBy: { userId: 'u-owner', roles: ['trusted'] },
      security: { execPreset: 'readonly', allowedDomains: ['api.example.com'] },
      allowedTools: ['weather'],
    });

    // Once IM creator's owner role is revoked, currentSenderRoles demotes roles fail-closed to []
    currentSenderRole = 'member';
    await jobs.runNow('det-tool-job');
    await vi.waitFor(() => expect(invokeCalls).toHaveLength(2), { timeout: 5000 });
    expect(invokeCalls[1]![3]).toMatchObject({
      jobId: 'det-tool-job',
      createdBy: { userId: 'u-owner', roles: [] },
    });
  });
});
