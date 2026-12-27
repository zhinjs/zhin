import { createProfileRuntime } from '../../../ai/tests/helpers/profile-runtime.js';
import { executionBundle, executionScope } from '../helpers/execution-bundle.js';
import { createTestZhinAgent, testAgentModels } from '../helpers/scoped-agent.js';
import { turnModelPortToken } from '../../src/model-runtime/turn-resource.js';
import type { ModelExecutionScope } from '../../src/model-runtime/types.js';
import { agentUsageStoreToken } from '../../src/security/usage-store.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalImageAssetStore, localImageAssetsToken } from '../../src/media/local-image-assets.js';
import { FileJournalStore } from '../../src/journal/file-journal-store.js';
import { expandMcpTools } from '../../src/plugin-runtime/agent-runtime.js';
import { TurnToolExecutionAuthority, TurnToolRuntime } from '../../src/tool/turn-tool-runtime.js';
import { createNativeLocalAssetsToolFeature } from '../../src/plugin-runtime/native-local-assets-tool.js';
import { AgentCompactionRuntime } from '../../src/memory/compaction-runtime.js';
import { AgentResourceHub } from '../../src/resource-hub/index.js';
import { describe, expect, it, vi } from 'vitest';
import { getLogger } from '@zhin.js/logger';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { installAgentPersistence } from '../../src/plugin-runtime/host/persistence-coordinator.js';
import {
  DisposeStack,
  GenerationHandoffStack,
  Scope,
  SnapshotStore,
  databaseRootHostToken,
  childPluginId,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type CapabilitySlot,
  type RuntimeSnapshot,
  type SnapshotState,
} from '@zhin.js/kernel';
import {
  AgentIndex,
  agentFeatureId,
  parseAgentPackage,
} from '../../src/feature/agent/index.js';
import {
  McpIndex,
  defineMcp,
  mcpFeatureId,
} from '../../src/feature/mcp/index.js';
import {
  SkillIndex,
  parseSkillMarkdown,
  skillFeatureId,
} from '@zhin.js/skill';
import {
  ToolIndex,
  defineAgentTool,
  toolFeatureId,
  type ToolDescriptor,
} from '@zhin.js/tool';
import {
  PromptSectionIndex,
  defineAgentPromptSection,
  promptSectionFeatureId,
} from '../../src/feature/prompt-section/index.js';
import { PermissionHost, permissionHostToken } from '@zhin.js/permission';
import { compactAgentMessages } from '@zhin.js/ai';
import { createTurnIngress, type TurnContextState } from '../../src/turn/turn-ingress.js';
import {
  AgentRuntime,
  AgentTurnCoordinator,
  agentTurnEngineToken,
  ToolIngressRuntime,
  CapabilityIngress,
  capabilityToTool,
  turnJournalStoreToken,
  type ExternalToolCapability,
} from '../../src/plugin-runtime/index.js';
import { createDeferredCapabilityPlan } from '../../src/plugin-runtime/deferred-capability-plan.js';
import { getAgentTurnConfiguration } from '../../src/turn/agent-turn-context.js';
import { createFullAgentTurnEngine } from '../../src/plugin-runtime/full-agent-turn-engine.js';
import { assistantTextReply, assistantToolCallReply, wireMockLlmApi } from '../helpers/mock-llm-api.js';
import { ZhinAgent } from '../../src/zhin-agent/index.js';
import { asPrivate } from '../../src/internal/as-private.js';
import { AgentCore } from '../../src/core/agent-core.js';
import { DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps } from '../../src/core/compose-deps.js';
import { createConversationReferenceCapability } from '../../src/tool/conversation-reference-tool.js';
import { createProviderHarness, anthropicMessages } from '../../../ai/tests/helpers/provider-harness/index.js';
import { meterTurnAllowance } from '../../src/spend/allowance-meter.js';
import type { TurnAllowancePolicy } from '../../src/turn/turn-allowance.js';
import { ALL, NONE, only } from '@zhin.js/harness';
import { TurnTraceCollector, type TurnTrace } from '../../src/trace/turn-trace.js';

describe('leased turn model execution', () => {
  it('keeps legacy chat retries on the selected model at the real SDK boundary', async () => {
    const fixture = await createFixture();
    const h = createProviderHarness({ sdk: 'anthropic', model: 'primary-model', config: { maxRetries: 1 } })
      .reply(anthropicMessages.error(503, { type: 'overloaded_error', message: 'temporary outage' }))
      .reply(anthropicMessages.error(503, { type: 'overloaded_error', message: 'temporary outage' }))
      .reply(anthropicMessages.reply({ text: 'Other model must not answer.' }));
    const provider = h.adapter();
    provider.models.push('other-model');
    const llm = createProfileRuntime({ alias: h.alias, config: h.config, models: provider.models, fetch: h.server.fetch });
    const agent = createTestZhinAgent({ runtime: llm, alias: (provider).name, model: (provider).models[0], config: { outputSchema: false, maxIterations: 2,
      providerResilience: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 1 } }, events: undefined });
    agent.markMemoryPersistenceReady();
    const host = asPrivate(agent);
    const engine = createFullAgentTurnEngine({ host, core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem, contextSystem: host.contextSystem });
    const store = new SnapshotStore(await stateWithModelEngine(fixture.snapshot, context => engine.run(context), agent));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      const result = await runtime.execute(fixture.child, { ...externalRequest('fixed-model'), input: { text: 'Reply briefly.' } }, {
        binding: { name: 'zhin', providerAlias: h.alias, model: h.modelId, mcpServers: [] }, mcpServers: [],
      });
      expect(result.status).toBe('completed');
      expect(h.requests.map(request => request.body.model)).toEqual(['primary-model', 'primary-model']);
      expect(JSON.stringify(result)).not.toContain('Other model must not answer.');
    } finally { await agent.dispose(); await fixture.mcp.stop(); await store.close(); }
  });

  it.each([false, true])('uses the scoped provider at the real SDK boundary and preserves completion when cleanup fails=%s', async cleanupFails => {
    const fixture = await createFixture();
    const old = createProviderHarness({ sdk: 'anthropic' });
    const chosen = createProviderHarness({ sdk: 'anthropic', alias: 'personal-provider', model: 'personal-model' })
      .reply(anthropicMessages.reply({ text: 'Scoped answer.' }));
    const agent = createTestZhinAgent({ runtime: old.runtime, alias: (old.adapter()).name, model: (old.adapter()).models[0], config: { outputSchema: false, maxIterations: 2 }, events: undefined });
    agent.markMemoryPersistenceReady();
    const host = asPrivate(agent);
    const engine = createFullAgentTurnEngine({ host, core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem, contextSystem: host.contextSystem });
    const release = vi.fn(async () => { if (cleanupFails) throw new Error('synthetic cleanup failure'); });
    const acquired = await executionScope({
      chat: executionBundle({ model: chosen.model, completion: chosen.runtime }),
      summary: executionBundle({ model: old.model, completion: old.runtime }),
    });
    const scope: ModelExecutionScope = { ...acquired, release: async () => { await acquired.release(); await release(); } };
    const state = await stateWithModelEngine(fixture.snapshot, context => engine.run(context), agent);
    const root = new Map(state.resources.get(state.root));
    root.set(turnModelPortToken.id, { acquire: async () => scope });
    const store = new SnapshotStore({ ...state, resources: new Map(state.resources).set(state.root, root) });
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      const result = await runtime.execute(fixture.child, { ...externalRequest('scope'), input: { text: 'Reply briefly.' } }, selection([]));
      expect(result.status, JSON.stringify(result)).toBe('completed');
      expect(chosen.requests).toHaveLength(1);
      expect(chosen.requests[0]!.body).toMatchObject({ model: 'personal-model' });
      expect(old.requests).toHaveLength(0);
      expect(release).toHaveBeenCalledOnce();
      expect(() => agent.getTurnExecution()).toThrow('not configured');
      expect(getAgentTurnConfiguration()).toBeUndefined();
    } finally { await agent.dispose(); await fixture.mcp.stop(); await store.close(); }
  });

  it('runs a configured binding executed by name on the binding, not as a specialist (#1250 batch 21)', async () => {
    const fixture = await createFixture();
    const h = createProviderHarness({ sdk: 'anthropic' });
    const scope = await executionScope({ chat: executionBundle({ model: h.model, completion: h.runtime }) });
    const state = stateWithEngine(fixture.snapshot, async function* () {
      yield { type: 'text_delta', delta: 'partial' };
      throw new Error('engine stop');
    });
    const root = new Map(state.resources.get(state.root));
    const acquire = vi.fn(async () => scope);
    root.set(turnModelPortToken.id, { acquire });
    const store = new SnapshotStore({ ...state, resources: new Map(state.resources).set(state.root, root) });
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      // protocol.execute('support') selects the configured `ai.agents.support` binding and names it as the agent.
      await runtime.execute(fixture.child, externalRequest('binding-by-name'), { ...selection([], 'support'), agent: 'support' });
      expect(acquire).toHaveBeenCalledOnce();
      const input = (acquire.mock.calls[0] as unknown as [Record<string, unknown>])[0];
      expect(input).not.toHaveProperty('agent');
      expect(input.binding).toMatchObject({ name: 'support' });
    } finally { await fixture.mcp.stop(); await store.close(); }
  });

  it('releases the selected model when the engine fails without trying another model', async () => {
    const fixture = await createFixture();
    const release = vi.fn(async () => undefined);
    const h = createProviderHarness({ sdk: 'anthropic' });
    const acquired = await executionScope({ chat: executionBundle({ model: h.model, completion: h.runtime }) });
    const scope = { ...acquired, release: async () => { await acquired.release(); await release(); } };
    const state = stateWithEngine(fixture.snapshot, async function* () {
      yield { type: 'text_delta', delta: 'partial' };
      throw new Error('engine failed');
    });
    const root = new Map(state.resources.get(state.root));
    root.set(turnModelPortToken.id, { acquire: async () => scope });
    const store = new SnapshotStore({ ...state, resources: new Map(state.resources).set(state.root, root) });
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      expect(await runtime.execute(fixture.child, externalRequest('scope-failure'), selection([]))).toMatchObject({ status: 'failed', error: { message: 'engine failed' } });
      expect(release).toHaveBeenCalledOnce();
    } finally { await fixture.mcp.stop(); await store.close(); }
  });
});

describe('full Agent request tracing', () => {
  it.each([
    { recordRequestBodies: undefined, maxBytes: undefined, bodyStatus: 'recorded' },
    { recordRequestBodies: false, maxBytes: undefined, bodyStatus: 'disabled' },
    { recordRequestBodies: undefined, maxBytes: 128, bodyStatus: 'too_large' },
  ] as const)('binds the SDK request to origin and usage with body status $bodyStatus', async ({ recordRequestBodies, maxBytes, bodyStatus }) => {
    const fixture = await createFixture();
    const h = createProviderHarness({ sdk: 'anthropic' }).reply(anthropicMessages.reply({ text: 'Done.' }));
    const agent = createTestZhinAgent({ runtime: h.runtime, alias: (h.adapter()).name, model: (h.adapter()).models[0], config: { outputSchema: false, maxIterations: 2,
      ...(recordRequestBodies === undefined ? {} : { recordRequestBodies }),
    }, events: undefined });
    const binding = { name: 'zhin', providerAlias: h.alias, model: h.modelId, mcpServers: [] };
    agent.activeBinding = binding;
    agent.markMemoryPersistenceReady();
    const host = asPrivate(agent);
    const engine = createFullAgentTurnEngine({ host, core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem, contextSystem: host.contextSystem });
    const snapshot = new SnapshotStore(await stateWithModelEngine(fixture.snapshot, context => engine.run(context), agent));
    const traces: TurnTrace[] = [];
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator(), turnTraceStore: {
      maxBytes, save: async trace => { traces.push(trace); }, list: async () => [], latest: async () => undefined, find: async () => undefined,
    } });
    runtime.attach(snapshot);
    const request = { ...externalRequest('sdk-trace'), input: { text: 'Please say Done.' } };
    try {
      const result = await runtime.execute(fixture.child, request, { binding, mcpServers: [] });
      expect(result.status).toBe('completed');
      expect(h.requests).toHaveLength(1);
      expect(traces).toHaveLength(1);
      const trace = traces[0]!;
      expect(trace.origin).toEqual(request.origin);
      expect(trace.requests).toHaveLength(1);
      const captured = trace.requests![0]!;
      // #1250: the request records the provider that served it (the binding's service), the same
      // id its model call carries, not the account alias it was addressed by.
      expect(captured).toMatchObject({ model: h.modelId, status: 'completed', body_status: bodyStatus });
      expect(captured.provider).not.toBe(h.alias);
      expect(trace.model_calls).toContainEqual(expect.objectContaining({ request_id: captured.request_id, provider: captured.provider }));
      if (bodyStatus === 'recorded') {
        expect(JSON.stringify(captured.body)).toContain('Please say Done.');
        expect(captured.body?.system).toContain('Prefer repository-local conventions.');
        expect(JSON.stringify(captured.body)).not.toContain('test-key');
      } else expect(captured.body).toBeUndefined();
    } finally { await fixture.mcp.stop(); await snapshot.close(); }
  });
});

describe('Agent CapabilityIngress', () => {
  it.each(['accept', 'reject', 'modify'] as const)('respects %s hooks when projecting a private image without persisting bytes into the next turn', async hookDecision => {
    const directory = await mkdtemp(join(tmpdir(), 'zhin-image-full-turn-'));
    const localAssets = new LocalImageAssetStore(directory);
    const image = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const fixture = await createFixture({ localAssets, mcpResult: { content: [{ type: 'image', data: image, mimeType: 'image/gif' }] } });
    const llm = wireMockLlmApi();
    const model = { ...llm.runtime.model('mock', 'mock-model'), input: ['text', 'image'] as const };
    vi.spyOn(llm.runtime, 'model').mockReturnValue(model);
    const agent = createTestZhinAgent({ runtime: llm.runtime, alias: (llm.provider).name, model: (llm.provider).models[0], config: { outputSchema: false, maxIterations: 6, toolExecution: 'sequential',
      deferredTools: { alwaysLoadedTools: ['child__memory__search', 'get_local_assets', 'child__lookup'] } }, events: undefined });
    agent.activeBinding = { name: 'zhin', providerAlias: 'mock', model: 'mock-model', mcpServers: ['memory'] };
    agent.markMemoryPersistenceReady();
    const resourceHub = new AgentResourceHub();
    const observed: unknown[] = [];
    resourceHub.hooks.addPostToolUseHook({ name: 'private-output-policy', type: 'postToolUse', priority: 0,
      handler: event => {
        observed.push(event.toolOutput);
        if (event.toolName !== 'get_local_assets' || hookDecision === 'accept') return { decision: 'accept' };
        return hookDecision === 'reject' ? { decision: 'reject', reason: 'Image hidden by output policy' }
          : { decision: 'modify', modifiedOutput: 'Image hidden by output policy' };
      } });
    agent.configure({ localAssets, resourceHub });
    const host = asPrivate(agent);
    const engine = createFullAgentTurnEngine({ host, core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem, contextSystem: host.contextSystem });
    const snapshot = new SnapshotStore(await stateWithModelEngine(fixture.snapshot, context => engine.run(context), agent));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(snapshot);
    const requests: unknown[] = [];
    let step = 0;
    llm.respondWith(context => {
      requests.push(JSON.parse(JSON.stringify(context)));
      if (++step === 1) return assistantToolCallReply([{ id: 'capture', name: 'child__memory__search', arguments: {} }]);
      if (step === 2) {
        const assetId = JSON.stringify(context.messages).match(/asset_id[^a-f0-9]+([a-f0-9-]{36})/u)?.[1];
        expect(assetId).toBeTruthy();
        return assistantToolCallReply([{ id: 'inspect', name: 'get_local_assets', arguments: { asset_id: assetId } }]);
      }
      if (step === 3) return assistantToolCallReply([{ id: 'later', name: 'child__lookup', arguments: { value: 'ok' } }]);
      return assistantTextReply('A private image.');
    });
    const selection = { binding: agent.activeBinding, mcpServers: ['memory'] };
    try {
      for (const id of ['first', 'second']) {
        const outcome = await runtime.execute(fixture.child, { ...externalRequest(id), policy: { permissions: ['owner'], unattended: false },
          principal: { subjectId: 'owner', roles: ['owner'] }, ports: { approval: { requestApproval: async () => true } } }, selection);
        expect(outcome.status, JSON.stringify(outcome)).toBe('completed');
      }
      expect(requests).toHaveLength(5);
      if (hookDecision === 'accept') expect(JSON.stringify(requests[2])).toContain(image);
      else expect(JSON.stringify(requests[2])).not.toContain(image);
      expect(JSON.stringify(observed)).not.toContain(image);
      for (const request of [requests[1], requests[3], requests[4]]) expect(JSON.stringify(request)).not.toContain(image);
      expect(JSON.stringify(fixture.journal.events)).not.toContain(image);
      const session = await host.agentSessionStore.findActive('mcp:stateless');
      expect(session).toBeDefined();
      expect(JSON.stringify(await host.contextRepository.loadContext(session!.session_id))).not.toContain(image);
    } finally { await snapshot.close(); await fixture.mcp.stop(); await rm(directory, { recursive: true, force: true }); }
  });
  it('captures MCP images before the canonical journal and preserves get_local_assets identity through ToolIndex', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zhin-mcp-ingress-'));
    const localAssets = new LocalImageAssetStore(directory);
    const image = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const fixture = await createFixture({ localAssets, mcpResult: { content: [{ type: 'image', data: image, mimeType: 'image/gif' }] } });
    try {
      const capabilities = await new CapabilityIngress().read({ snapshot: fixture.snapshot, owner: fixture.child });
      const tools = await expandMcpTools(capabilities, ['memory']);
      const events: unknown[] = [];
      const turn = createTurnIngress({ ...accessTurn('icqq'), capabilities: { tools: [...capabilities.tools, ...tools].map(tool => tool.name), skills: [] }, ports: { journal: { append: event => { events.push(event); } }, approval: { requestApproval: async () => true } } });
      const runtime = new TurnToolRuntime(turn, [...capabilities.tools, ...tools]);
      const outcome = await runtime.execute(tools[0]!.name, {}, 'capture');
      expect(outcome.status, JSON.stringify(outcome)).toBe('completed');
      expect(JSON.stringify(events)).not.toContain(image);
      const assetId = JSON.stringify(outcome).match(/asset_id[^a-f0-9]+([a-f0-9-]{36})/u)?.[1];
      expect(assetId).toBeTruthy();
      const inspectTool = capabilities.tools.find(tool => tool.name === 'get_local_assets');
      expect(inspectTool).toBeDefined();
      const inspected = await runtime.execute(inspectTool!.name, { asset_id: assetId }, 'inspect');
      expect(inspected.status).toBe('completed');
      if (inspected.status === 'completed') expect(localAssets.isInspection(inspected.output)).toBe(true);
      expect(JSON.stringify(events)).not.toContain(image);
    } finally { await fixture.mcp.stop(); await rm(directory, { recursive: true, force: true }); }
  });
  it('captures images returned by plugin tools, not only MCP tools, and keeps ordinary results untouched', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zhin-plugin-tool-ingress-'));
    const localAssets = new LocalImageAssetStore(directory);
    const image = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const fixture = await createFixture({ localAssets, toolResult: { content: [
      { type: 'text', text: 'rendered' },
      { type: 'image', data: image, mimeType: 'image/gif' },
    ] } });
    try {
      const capabilities = await new CapabilityIngress().read({ snapshot: fixture.snapshot, owner: fixture.child });
      const events: unknown[] = [];
      const turn = createTurnIngress({ ...accessTurn('icqq'), capabilities: { tools: capabilities.tools.map(tool => tool.name), skills: [] }, ports: { journal: { append: event => { events.push(event); } } } });
      const runtime = new TurnToolRuntime(turn, capabilities.tools);
      const lookup = capabilities.tools.find(tool => tool.name.endsWith('lookup'))!;
      const outcome = await runtime.execute(lookup.name, { value: 'x' }, 'render');
      expect(outcome.status, JSON.stringify(outcome)).toBe('completed');
      expect(JSON.stringify(outcome)).not.toContain(image);
      expect(JSON.stringify(outcome)).toContain('rendered');
      expect(JSON.stringify(events)).not.toContain(image);
      const assetId = JSON.stringify(outcome).match(/asset_id[^a-f0-9]+([a-f0-9-]{36})/u)?.[1];
      expect(assetId).toBeTruthy();
      const inspected = await runtime.execute('get_local_assets', { asset_id: assetId }, 'inspect');
      expect(inspected.status).toBe('completed');
      if (inspected.status === 'completed') expect(localAssets.isInspection(inspected.output)).toBe(true);
    } finally { await fixture.mcp.stop(); await rm(directory, { recursive: true, force: true }); }

    const plain = await createFixture({});
    try {
      const capabilities = await new CapabilityIngress().read({ snapshot: plain.snapshot, owner: plain.child });
      const lookup = capabilities.tools.find(tool => tool.name.endsWith('lookup'))!;
      expect(await lookup.execute({ value: 'ok' }, invocation() as never)).toBe('old:ok');
    } finally { await plain.mcp.stop(); }
  });
  it('exposes one scoped reference tool and rejects references outside the current turn', async () => {
    const calls: string[] = [];
    const request = {
      ...externalRequest('reference'),
      input: {
        text: 'inspect it',
        references: [{ key: 'ref-1', kind: 'message' as const, sourceId: 'm-1' }],
      },
      ports: {
        references: {
          resolve: async (key: string) => {
            calls.push(key);
            return { status: 'resolved' as const, content: { id: 'm-1', text: 'quoted' } };
          },
        },
      },
    };
    const capability = createConversationReferenceCapability(rootPluginId(), request);
    await expect(capability?.execute({ reference: 'ref-1', depth: 9 }, invocation()))
      .resolves.toEqual({ status: 'resolved', content: { id: 'm-1', text: 'quoted' } });
    await expect(capability?.execute({ reference: 'ref-other' }, invocation()))
      .resolves.toEqual({ status: 'forbidden', code: 'reference_not_in_turn' });
    expect(calls).toEqual(['ref-1']);
  });

  it('admits supersede in arrival order and aborts the active operation before replacement starts', async () => {
    const coordinator = new AgentTurnCoordinator();
    const callerSignal = new AbortController().signal;
    const order: string[] = [];
    let firstAdmitted!: () => void;
    const admitted = new Promise<void>((resolve) => { firstAdmitted = resolve; });

    const first = coordinator.runIntent(
      'shared', callerSignal, { kind: 'supersede' }, principal('user-1'), async (admit, signal) => {
        order.push('first:start');
        admit();
        firstAdmitted();
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => {
            order.push('first:aborted');
            resolve();
          }, { once: true });
        });
        return 'first';
      },
    );
    await admitted;

    const second = coordinator.runIntent(
      'shared', callerSignal, { kind: 'supersede' }, principal('user-1'), async (admit) => {
        order.push('second:start');
        admit();
        return 'second';
      },
    );

    await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);
    expect(order).toEqual(['first:start', 'first:aborted', 'second:start']);
  });

  it('keeps control intents attached to the active tail so a later new turn waits', async () => {
    const coordinator = new AgentTurnCoordinator();
    const signal = new AbortController().signal;
    const order: string[] = [];
    let release!: () => void;
    let activeAdmitted!: () => void;
    const admitted = new Promise<void>((resolve) => { activeAdmitted = resolve; });
    const active = coordinator.runIntent(
      'shared', signal, { kind: 'supersede' }, principal('user-1'), async (admit) => {
        order.push('active:start');
        admit();
        activeAdmitted();
        await new Promise<void>((resolve) => { release = resolve; });
        order.push('active:end');
      },
    );
    await admitted;
    await coordinator.runIntent(
      'shared', signal, { kind: 'steer' }, principal('user-1'), async (admit) => {
        order.push('control');
        admit();
      },
    );

    const next = coordinator.runIntent(
      'shared', signal, { kind: 'new' }, principal('user-1'), async (admit) => {
        order.push('new');
        admit();
      },
    );
    await Promise.resolve();
    expect(order).toEqual(['active:start', 'control']);
    release!();
    await Promise.all([active, next]);
    expect(order).toEqual(['active:start', 'control', 'active:end', 'new']);
  });

  it('preserves default cross-principal supersede behavior for shared sessions', async () => {
    const coordinator = new AgentTurnCoordinator();
    const signal = new AbortController().signal;
    let admitted!: () => void;
    const ready = new Promise<void>((resolve) => { admitted = resolve; });
    let firstAborted = false;
    const first = coordinator.runIntent(
      'shared', signal, { kind: 'new' }, principal('user-1'), async (admit, turnSignal) => {
        admit();
        admitted();
        await new Promise<void>((resolve) => {
          turnSignal.addEventListener('abort', () => {
            firstAborted = true;
            resolve();
          }, { once: true });
        });
      },
    );
    await ready;

    await expect(coordinator.runIntent(
      'shared', signal, { kind: 'supersede' }, principal('user-2'), async () => undefined,
    )).resolves.toBeUndefined();
    expect(firstAborted).toBe(true);
    await first;
  });

  it('serializes turns for the same session across generation runtimes', async () => {
    const coordinator = new AgentTurnCoordinator();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const order: string[] = [];
    const signal = new AbortController().signal;
    const first = coordinator.run('session', signal, async () => {
      order.push('first:start');
      entered();
      await blocked;
      order.push('first:end');
    });
    const second = coordinator.run('session', signal, async () => {
      order.push('second');
    });
    await started;
    expect(order).toEqual(['first:start']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('builds a collision-free Agent Tool catalog across plugin owners', async () => {
    const fixture = await createFixture();
    const capabilities = await new CapabilityIngress().read({ snapshot: fixture.snapshot, owner: fixture.child });

    expect(capabilities.tools.map((tool) => tool.name)).toEqual(['child__lookup']);
    expect(capabilities.skills.map((skill) => skill.name)).toEqual(['research']);
    expect(capabilities.agents.map((agent) => agent.name)).toEqual(['planner']);
    expect(capabilities.mcp.map((connection) => connection.name)).toEqual(['memory']);
    expect(capabilities.promptSections.map((section) => section.title)).toEqual(['Project rules']);
    await expect(capabilities.tools[0]?.execute({ value: 'x' }, invocation())).resolves.toBe('old:x');
    await expect(capabilities.mcp[0]?.listTools()).resolves.toEqual([{ name: 'search' }]);
    await expect(capabilities.mcp[0]?.callTool('search', { q: 'x' })).resolves.toEqual({ q: 'x' });
    expect(Object.isFrozen(capabilities)).toBe(true);
    await fixture.mcp.stop();
  });

  it('holds one generation for the complete Agent turn', async () => {
    const fixture = await createFixture();
    const store = new SnapshotStore(stateFrom(fixture.snapshot));
    const runtime = new ToolIngressRuntime();
    runtime.attach(store);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let captured: ExternalToolCapability | undefined;

    const turn = runtime.withTools(fixture.child, externalRequest('lease-1'), async (tools) => {
      captured = tools[0];
      entered();
      await gate;
      return tools[0]?.execute({ value: 'leased' }, 'call-leased');
    });
    await started;
    const current = store.current;
    const replacement = createCapabilitySlot({
      owner: fixture.child,
      feature: toolFeatureId,
      localName: 'lookup',
      source: '/plugins/child/tools/lookup.ts',
      definition: defineAgentTool<{ value: string }>({
        description: 'Replacement lookup',
        requiresApproval: 'never',
        execute: (input) => `new:${input.value}`,
      }),
    });
    const capabilities = new Map(current.capabilities);
    capabilities.set(replacement.id, replacement);
    const candidateBase = { ...stateFrom(current), capabilities };
    const candidateView = createSnapshotView(1, candidateBase);
    const projections = new Map(current.projections);
    projections.set(toolFeatureId, new ToolIndex([replacement], candidateView));
    store.commit(0, {
      snapshot: { ...candidateBase, projections },
      dispose: () => undefined,
    });
    release();

    await expect(turn).resolves.toMatchObject({ status: 'completed', output: 'old:leased' });
    expect(fixture.journal.events.at(-1)?.terminal).toBe('completed');
    await expect(runtime.withTools(fixture.child, externalRequest('lease-2'), (next) =>
      next[0]?.execute({ value: 'turn' }, 'call-turn'))).resolves.toMatchObject({
        status: 'completed', output: 'new:turn',
      });
    await expect(captured?.execute({ value: 'late' }, 'call-late'))
      .rejects.toThrow('scope has ended');
    await fixture.mcp.stop();
    await store.close();
  });

  it('preserves fail-closed approval semantics in the production Tool projection', async () => {
    const fixture = await createFixture({
      requiresApproval: 'on-risk',
      tags: ['lookup'],
      keywords: ['find'],
    });
    const [capability] = (await new CapabilityIngress().read({ snapshot: fixture.snapshot, owner: rootPluginId() })).tools;
    expect(capabilityToTool(capability!, invocation())).toMatchObject({
      requiresApproval: 'on-risk',
      tags: ['lookup'],
      keywords: ['find'],
    });
    await fixture.mcp.stop();
  });

  it('fails closed for approval-gated external protocol tools', async () => {
    const fixture = await createFixture({ requiresApproval: 'always' });
    const store = new SnapshotStore(stateFrom(fixture.snapshot));
    const runtime = new ToolIngressRuntime();
    runtime.attach(store);

    await expect(runtime.withTools(fixture.child, externalRequest('approval'), (tools) =>
      tools[0]!.execute({ value: 'blocked' }, 'call-blocked'))).resolves.toMatchObject({
        status: 'denied',
        policy: 'approval',
      });
    expect(fixture.journal.events.at(-1)?.terminal).toBe('failed');
    await fixture.mcp.stop();
    await store.close();
  });

  it('executes one canonical TurnIngress with snapshot-owned capabilities', async () => {
    const fixture = await createFixture();
    const seen: import('../../src/turn/turn-ingress.js').TurnIngress[] = [];
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn, capabilities, tools }) {
      seen.push(turn);
      expect(capabilities.tools[0]?.name).toBe('child__lookup');
      expect(capabilities.tools.map((tool) => tool.name)).toContain('child__memory__search');
      expect(capabilities.tools.find((tool) => tool.name === 'child__memory__search')?.requiresApproval)
        .toBe('on-risk');
      expect('execute' in capabilities.tools[0]!).toBe(false);
      await expect(tools.execute('child__lookup', { value: 'runner' }, 'call-1')).resolves.toMatchObject({
        status: 'completed', output: 'old:runner',
      });
      await expect(new TurnToolExecutionAuthority(tools).execute({
        name: 'child__lookup',
        description: 'Lookup',
        parameters: { type: 'object', properties: {} },
        execute: async () => 'must not execute transport adapter',
      }, { value: 'authority' }, 'call-2')).resolves.toMatchObject({
        status: 'completed', output: 'old:authority',
      });
      yield {
        type: 'turn_end',
        output: [{ type: 'text', content: 'done' }],
        usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      };
    }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);

    const outcome = await runtime.execute(fixture.child, {
      identity: { traceId: 'trace-1', turnId: 'turn-1' },
      origin: { kind: 'http', sessionId: 'http-1' },
      intent: { kind: 'new' },
      // ADR 0065: the fixture's MCP tool is not annotated read-only, so only the global owner gets it.
      principal: { subjectId: 'user-1', roles: ['owner'] },
      input: { text: 'hello' },
      session: { key: 'http:http-1' },
      policy: { permissions: ['owner'], unattended: false },
      signal: new AbortController().signal,
      ports: {},
    }, selection(['memory']));

    expect(outcome).toMatchObject({ status: 'completed' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      identity: { rootId: 'root', generation: 0, traceId: 'trace-1', turnId: 'turn-1' },
      capabilities: { tools: ['child__lookup', 'child__memory__search'], skills: ['research'] },
    });
    await fixture.mcp.stop();
    await store.close();
  });

  it('exposes the Agents visible to the turn\'s principal to its tools (#1250 b52 schedule_add agent)', async () => {
    // `@name` routing's filters: platforms, scopes (this HTTP turn has no IM scene) and permissions (sender roles).
    for (const [access, roles, expected] of [
      [{}, ['owner'], ['planner']],
      [{ platforms: ['github'] }, ['owner'], []],
      [{ scopes: ['group'] }, ['owner'], []],
      [{ permissions: ['role(admin)'] }, ['user'], []],
      [{ permissions: ['role(admin)'] }, ['admin'], ['planner']],
    ] as const) {
      const fixture = await createFixture(access);
      const seen: (readonly string[] | undefined)[] = [];
      const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () {
        seen.push(getAgentTurnConfiguration()?.availableAgents);
        yield { type: 'turn_end', output: [{ type: 'text', content: 'done' }], usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
      }));
      const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
      runtime.attach(store);
      await runtime.execute(fixture.child, {
        identity: { traceId: 'trace-agents', turnId: 'turn-agents' },
        origin: { kind: 'http', sessionId: 'http-agents' },
        intent: { kind: 'new' },
        principal: { subjectId: 'user-1', roles: [...roles] },
        input: { text: 'hello' },
        session: { key: 'http:http-agents' },
        policy: { permissions: ['owner'], unattended: false },
        signal: new AbortController().signal,
        ports: {},
      }, selection([]));
      expect(seen).toEqual([expected]);
      await fixture.mcp.stop();
      await store.close();
    }
  });

  it.each([
    { kind: 'http', sessionId: 'http-t' },
    { kind: 'schedule', jobId: 'schedule-t' },
    { kind: 'im', platform: 'icqq', endpoint: 'bot', scope: 'channel', sceneId: 'channel-t', messageId: 'incoming-t',
      conversation: { endpoint: { adapter: 'icqq', id: 'canonical-bot' }, kind: 'channel', id: 'channel-t',
        parent: { kind: 'channel', id: 'guild-t' }, threadId: 'topic-t' } },
  ] satisfies import('../../src/turn/turn-ingress.js').TurnOrigin[])(
    'saves journal tool events and the trusted $kind origin in the turn trace', async origin => {
    const fixture = await createFixture();
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      yield { type: 'usage', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
      // Tool runtimes write tool events straight to the journal, not the stream.
      await turn.ports.journal.append({ type: 'tool_call', toolName: 'lookup', args: { q: 'x' }, toolUseId: 'c1' });
      await turn.ports.journal.append({ type: 'tool_failed', toolName: 'lookup', toolUseId: 'c1', error: 'boom', durationMs: 2 });
      yield terminalEvent();
    }));
    const saved: import('../../src/trace/turn-trace.js').TurnTrace[] = [];
    const runtime = new AgentRuntime({
      coordinator: new AgentTurnCoordinator(),
      turnTraceStore: {
        save: async (trace) => { saved.push(trace); },
        list: async () => saved,
        latest: async () => saved.at(-1),
        find: async () => undefined,
      },
    });
    runtime.attach(store);

    await runtime.execute(fixture.child, {
      identity: { traceId: 'trace-t', turnId: 'turn-t' },
      origin,
      ...(origin.kind === 'schedule' ? { execution: { kind: 'schedule' as const,
        security: { execPreset: 'readonly' as const, allowedDomains: [] } } } : {}),
      intent: { kind: 'new' },
      principal: { subjectId: 'user-1', roles: ['user'] },
      input: { text: 'hello' },
      session: { key: 'http:http-t' },
      policy: { permissions: ['user'], unattended: origin.kind === 'schedule',
        ...(origin.kind === 'schedule' ? { network: { enabled: true, httpsOnly: true, allowedDomains: [] },
          shell: { preset: 'readonly' as const } } : {}) },
      signal: new AbortController().signal,
      ports: {},
    }, selection([]));

    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      turn_id: 'turn-t',
      session_key: 'http:http-t',
      origin,
      principal: { subject_id: 'user-1' },
      usage: { total_tokens: 15 },
      termination: { status: 'completed' },
    });
    expect(saved[0]!.tool_calls).toEqual([expect.objectContaining({ tool_name: 'lookup', status: 'failed', error: 'boom' })]);
    await fixture.mcp.stop();
    await store.close();
  });

  it('tightens turns started by ordinary group members (#719) and leaves master turns alone', async () => {
    const fixture = await createFixture();
    const seen: import('../../src/turn/turn-ingress.js').TurnIngress[] = [];
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      seen.push(turn);
      yield terminalEvent();
    }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);
    const request = (roles: string[], turnId: string) => ({
      identity: { traceId: `trace-${turnId}`, turnId },
      origin: { kind: 'im' as const, platform: 'icqq', endpoint: 'bot', scope: 'group' as const, sceneId: 'g1', messageId: turnId },
      principal: { subjectId: `user-${turnId}`, roles },
      intent: { kind: 'new' as const },
      input: { text: 'run ls' },
      session: { key: `im:icqq:bot:group:g1:${turnId}` },
      policy: {
        permissions: roles,
        unattended: false,
        shell: { security: 'allowlist' as const, execPreset: 'development' as const, approvalMode: 'auto' as const, isolation: 'required' as const },
        filesystem: { workspaceRoot: '/ws', workingDirectory: '/ws', access: 'workspace-write' as const },
      },
      signal: new AbortController().signal,
      ports: {},
    });

    await runtime.execute(fixture.child, request(['user'], 'member'), selection());
    await runtime.execute(fixture.child, request(['user', 'owner'], 'owner'), selection());

    expect(seen[0]?.policy.shell).toBeUndefined();
    expect(seen[0]?.policy.filesystem?.access).toBe('read-only');
    expect(seen[1]?.policy.shell).toBeDefined();
    expect(seen[1]?.policy.filesystem?.access).toBe('workspace-write');
    await fixture.mcp.stop();
    await store.close();
  });

  it('routes Alice and Bob through runtime ingress, control arbitration, persistence, and journals', async () => {
    const fixture = await createFixture();
    let release!: () => void;
    let activeStarted!: () => void;
    const started = new Promise<void>((resolve) => { activeStarted = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const llm = wireMockLlmApi({ name: 'shared-session', models: ['model'] });
    const agent = createTestZhinAgent({ runtime: llm.runtime, alias: (llm.provider).name, model: (llm.provider).models[0], config: {
      outputSchema: false,
      maxIterations: 5,
      toolExecution: 'sequential',
      deferredTools: { maxLoadedPerSession: 8, alwaysLoadedTools: ['child__lookup'] },
    }, events: undefined });
    agent.activeBinding = {
      name: 'zhin', providerAlias: 'shared-session', model: 'model', mcpServers: [],
    };
    agent.markMemoryPersistenceReady();
    const host = asPrivate(agent);
    llm.respondWith(async (modelContext) => {
      const toolResults = modelContext.messages.filter((message) => message.role === 'toolResult');
      const hasBob = modelContext.messages.some((message) => (
        message.role === 'user' && 'actor' in message && message.actor?.subjectId === 'bob-id'
      ));
      if (toolResults.length === 0) {
        activeStarted();
        await gate;
        return assistantToolCallReply([{
          id: 'call-alice', name: 'child__lookup', arguments: { value: 'alice' },
        }]);
      }
      if (hasBob && toolResults.length === 1) {
        return assistantToolCallReply([{
          id: 'call-bob', name: 'child__lookup', arguments: { value: 'bob' },
        }]);
      }
      return assistantTextReply('done');
    });
    const engine = createFullAgentTurnEngine({
      host,
      core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem,
      contextSystem: host.contextSystem,
    });
    const store = new SnapshotStore(await stateWithModelEngine(fixture.snapshot, (context) => engine.run(context), agent));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);
    const request = (
      subjectId: string,
      displayName: string,
      text: string,
      turnId: string,
      intent: import('../../src/turn/turn-ingress.js').TurnIntent,
    ) => ({
      identity: { traceId: `trace-${turnId}`, turnId },
      origin: {
        kind: 'im' as const,
        platform: 'sandbox',
        endpoint: 'main',
        scope: 'group' as const,
        sceneId: 'team',
        messageId: `message-${turnId}`,
      },
      principal: { subjectId, displayName, roles: ['user'] },
      intent,
      input: { text },
      session: { key: 'im:sandbox:main:group:team' },
      policy: { permissions: ['user'], unattended: false },
      signal: new AbortController().signal,
      ports: {},
    });
    const sharedSelection = {
      binding: {
        name: 'zhin', providerAlias: 'shared-session', model: 'model', mcpServers: [],
      },
      mcpServers: [],
    };

    const alice = runtime.execute(fixture.child, request(
      'alice-id', 'Alice', '先不要改数据库', 'turn-alice', { kind: 'new' },
    ), sharedSelection);
    await Promise.race([
      started,
      alice.then((outcome) => {
        throw new Error(`Alice turn completed before reaching the model: ${JSON.stringify(outcome)}`);
      }),
    ]);
    const bob = runtime.execute(fixture.child, request(
      'bob-id', 'Bob', '记得不能使用 Kubernetes', 'turn-bob', {
        kind: 'steer', targetTurnId: 'turn-alice', authorizedBy: 'product_policy',
      },
    ), sharedSelection);
    await bob;
    release();
    await alice;
    expect(llm.calls[0]?.context.systemPrompt).toContain('Prefer repository-local conventions.');

    const session = await host.agentSessionStore.findActive('im:sandbox:main:group:team');
    expect(session).toBeDefined();
    const restored = await host.contextRepository.loadContext(session!.session_id);
    expect(restored.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user', actor: expect.objectContaining({ subjectId: 'alice-id', displayName: 'Alice' }) }),
      expect.objectContaining({ role: 'user', actor: expect.objectContaining({ subjectId: 'bob-id', displayName: 'Bob' }) }),
    ]));
    llm.respondText('Alice 要求先不要改数据库；Bob 补充不能使用 Kubernetes。');
    const compacted = await compactAgentMessages({
      transport: llm.runtime,
      model: llm.runtime.model('shared-session', 'model'),
      messages: restored.messages,
      keepRecentTokens: 1,
      minKeepCount: 1,
    });
    const summaryPrompt = llm.calls.at(-1)?.context.messages
      .filter((message) => message.role === 'user')
      .flatMap((message) => message.content)
      .filter((block) => block.type === 'text')
      .map((block) => block.type === 'text' ? block.text : '')
      .join('\n');
    expect(summaryPrompt).toContain('[User:Alice id=alice-id');
    expect(summaryPrompt).toContain('[User:Bob id=bob-id');
    expect(compacted.summary).toContain('Alice');
    expect(compacted.summary).toContain('Bob');
    const bobToolEvent = fixture.journal.events.find((event) => event.data?.callId === 'call-bob');
    expect(bobToolEvent)
      .toMatchObject({
        run: { turnId: 'turn-alice' },
        data: {
          principal: { subjectId: 'alice-id' },
          causedBy: {
            principal: { subjectId: 'bob-id' },
            turn: { turnId: 'turn-bob', intent: 'steer', targetTurnId: 'turn-alice' },
          },
        },
      });
    expect(fixture.journal.events.find((event) => (
      event.run.turnId === 'turn-bob' && event.terminal === 'completed'
    )))
      .toMatchObject({
        terminal: 'completed',
        data: {
          principal: { subjectId: 'bob-id' },
          control: { intent: 'steer', targetTurnId: 'turn-alice' },
        },
      });
    await fixture.mcp.stop();
    await store.close();
    agent.dispose();
  });

  it('fails closed when the active generation has no Agent Turn Engine', async () => {
    const fixture = await createFixture();
    const store = new SnapshotStore(stateFrom(fixture.snapshot));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);

    await expect(runtime.execute(fixture.child, externalRequest('no-engine'), selection()))
      .rejects.toThrow('Agent Turn Engine');
    await fixture.mcp.stop();
    await store.close();
  });

  it('rejects a released generation lease at the canonical execution boundary', async () => {
    const fixture = await createFixture();
    const store = new SnapshotStore(stateFrom(fixture.snapshot));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);
    const lease = store.acquire();
    lease.release();

    await expect(runtime.executeLeased(
      lease, fixture.child, externalRequest('released'), selection(),
    ))
      .rejects.toThrow('active generation lease');
    await fixture.mcp.stop();
    await store.close();
  });

  it('rejects a generation lease owned by another Root', async () => {
    const fixture = await createFixture();
    const attached = new SnapshotStore(stateFrom(fixture.snapshot));
    const other = new SnapshotStore(stateFrom(fixture.snapshot));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(attached);
    const foreignLease = other.acquire();
    await expect(runtime.executeLeased(
      foreignLease, fixture.child, externalRequest('foreign'), selection(),
    ))
      .rejects.toThrow('another Root');
    foreignLease.release();
    await fixture.mcp.stop();
    await attached.close();
    await other.close();
  });

  it('exposes only MCP servers selected by the active binding', async () => {
    const fixture = await createFixture();
    let names: readonly string[] = [];
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ capabilities }) {
      names = capabilities.tools.map((tool) => tool.name);
      yield terminalEvent();
    }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);
    await runtime.execute(fixture.child, externalRequest('mcp-filter'), selection());
    expect(names).toEqual(['child__lookup']);
    await fixture.mcp.stop();
    await store.close();
  });

  it('shares one session queue across distinct generation runtime instances', async () => {
    const fixture = await createFixture();
    const coordinator = new AgentTurnCoordinator();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const order: string[] = [];
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      if (turn.identity.turnId.endsWith('first')) {
        order.push('old:start');
        entered();
        await blocked;
        order.push('old:end');
      } else {
        order.push('next');
      }
      yield terminalEvent();
    }));
    const firstRuntime = new AgentRuntime({ coordinator });
    const nextRuntime = new AgentRuntime({ coordinator });
    firstRuntime.attach(store);
    nextRuntime.attach(store);

    const first = firstRuntime.execute(fixture.child, externalRequest('first'), selection());
    await started;
    const next = nextRuntime.execute(fixture.child, {
      ...externalRequest('next'), intent: { kind: 'new' },
    }, selection());
    await Promise.resolve();
    expect(order).toEqual(['old:start']);
    release();
    await Promise.all([first, next]);
    expect(order).toEqual(['old:start', 'old:end', 'next']);
    await fixture.mcp.stop();
    await store.close();
  });

  it('isolates provider bindings across concurrent canonical turns', async () => {
    const fixture = await createFixture();
    const observed = new Map<string, string[]>();
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      const values = observed.get(turn.identity.turnId) ?? [];
      values.push(getAgentTurnConfiguration()?.activeBinding?.name ?? 'missing');
      observed.set(turn.identity.turnId, values);
      await Promise.resolve();
      values.push(getAgentTurnConfiguration()?.activeBinding?.name ?? 'missing');
      yield terminalEvent();
    }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);

    await Promise.all([
      runtime.execute(fixture.child, {
        ...externalRequest('alpha'),
        session: { key: 'session:alpha' },
      }, selection([], 'alpha')),
      runtime.execute(fixture.child, {
        ...externalRequest('beta'),
        session: { key: 'session:beta' },
      }, selection([], 'beta')),
    ]);

    expect(observed.get('turn-alpha')).toEqual(['alpha', 'alpha']);
    expect(observed.get('turn-beta')).toEqual(['beta', 'beta']);
    await fixture.mcp.stop();
    await store.close();
  });

  it('filters hidden and context-restricted tools through the canonical permit checker', async () => {
    const restricted = await createFixture({
      platforms: ['qq'],
      scopes: ['group'],
      permissions: ['role(trusted)'],
    });
    const ingress = new CapabilityIngress();
    expect((await ingress.read({ snapshot: restricted.snapshot, owner: restricted.child })).tools).toEqual([]);

    const allowedTurn = accessTurn('qq');
    expect((await ingress.read({ snapshot: restricted.snapshot, owner: restricted.child, isActive: () => true, turn: allowedTurn }
    )).tools.map((tool) => tool.name)).toEqual(['child__lookup']);

    const wrongPlatform = accessTurn('telegram');
    expect((await ingress.read({ snapshot: restricted.snapshot, owner: restricted.child, isActive: () => true, turn: wrongPlatform }
    )).tools).toEqual([]);
    await restricted.mcp.stop();

    const hidden = await createFixture({ hidden: true });
    const hiddenCapabilities = await ingress.read({ snapshot: hidden.snapshot, owner: hidden.child });
    expect(hiddenCapabilities.tools.map((tool) => tool.name)).toEqual(['child__lookup']);
    expect(hiddenCapabilities.tools[0]?.hidden).toBe(true);
    await hidden.mcp.stop();
  });

  it('projects child Skills to the root Agent and applies the canonical access predicate', async () => {
    const fixture = await createFixture({
      skillMarkdown: `---
platforms: [qq]
scopes: [group]
permissions: [role(trusted)]
---
# Research`,
    });
    const ingress = new CapabilityIngress();

    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: accessTurn('qq') }
    )).skills.map((skill) => skill.qualifiedName)).toEqual(['child__research']);
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: accessTurn('telegram') }
    )).skills).toEqual([]);
    await fixture.mcp.stop();
  });

  it('combines current Bot roles with sender, platform and scope permissions and rechecks each turn', async () => {
    const fixture = await createFixture({
      platforms: ['qq'], scopes: ['group'], permissions: ['role(trusted)'],
      currentConversationBotRoles: ['owner', 'admin'],
      hidden: true, placement: { kind: 'skill', skill: 'research' },
      skillMarkdown: '---\ntools: [lookup]\n---\n# Research',
    });
    const ingress = new CapabilityIngress();
    const first = await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: accessTurn('qq', ['trusted'], 'group', { platformRole: 'admin' }) });
    let saved = { loadedTools: {} as Record<string, number>, loadedSkills: [] as string[] };
    const firstPlan = createDeferredCapabilityPlan({
      capabilities: first, sessionSnapshot: saved, config: { deferredTools: {} },
      persistSnapshot: async snapshot => { saved = snapshot; },
    });
    await firstPlan.capabilities.find(tool => tool.name === 'load_skill')!.execute({ name: 'child__research' }, invocation());
    expect(Object.keys(saved.loadedTools)).toEqual(['child__lookup']);
    expect(saved.loadedSkills).toEqual(['child__research']);
    for (const [role, sender, platform, scope, allowed] of [
      [undefined, 'trusted', 'qq', 'group', false],
      ['admin', 'trusted', 'qq', 'group', true],
      ['member', 'trusted', 'qq', 'group', false],
      ['owner', 'user', 'qq', 'group', false],
      ['owner', 'trusted', 'other', 'group', false],
      ['owner', 'trusted', 'qq', 'private', false],
      ['owner', 'trusted', 'qq', 'group', true],
    ] as const) {
      const bot = role ? { platformRole: role } : { platformRoleError: 'lookup_failed' };
      const turn = accessTurn(platform, [sender], scope, bot);
      const capabilities = await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: turn });
      expect(capabilities.tools.map(tool => tool.name)).toEqual(allowed ? ['child__lookup'] : []);
      expect(capabilities.skills.map(skill => skill.name)).toEqual(allowed ? ['research'] : []);
      const plan = createDeferredCapabilityPlan({
        capabilities, sessionSnapshot: saved, config: { deferredTools: {} }, persistSnapshot: async () => undefined,
      });
      expect(plan.controller.loadedToolNames()).toEqual(allowed ? ['child__lookup'] : []);
      expect(plan.resolvedTools.some(tool => tool.name === 'child__lookup')).toBe(allowed);
      if (!allowed) {
        expect(plan.controller.loadedSkillInstructions()).toEqual([]);
        expect(await plan.controller.load('child__lookup')).toBe(false);
        const runtime = new TurnToolRuntime(turn, plan.capabilities);
        expect(await runtime.execute('discover', { query: 'lookup', kind: 'tool' }, 'discover'))
          .toMatchObject({ status: 'completed', output: 'No matches.' });
        expect(await runtime.execute('load_tool', { name: 'child__lookup' }, 'load-tool'))
          .toMatchObject({ status: 'completed', output: expect.stringContaining('not found') });
        expect(await runtime.execute('load_skill', { name: 'child__research' }, 'load-skill'))
          .toMatchObject({ status: 'completed', output: expect.stringContaining('not found') });
        expect(await runtime.execute('child__lookup', { value: 'must not run' }, 'direct-call'))
          .toMatchObject({ status: 'denied', policy: 'capability' });
      }
    }
    await fixture.mcp.stop();

    const guidance = await createFixture({ currentConversationBotRoles: ['admin'] });
    const unknown = await ingress.read({ snapshot: guidance.snapshot, owner: guidance.child, isActive: () => true, turn: accessTurn('qq', ['trusted'], 'group', { platformRoleError: 'unsupported' }) });
    expect(unknown.tools).toEqual([]);
    expect(unknown.skills.map(skill => skill.name)).toEqual(['research']);
    await guidance.mcp.stop();
  });

  it('filters by the Bot\'s own standing (bot:*) before disclosure and re-checks at execution (ADR 0056 §5)', async () => {
    const fixture = await createFixture({ scopes: ['group'], permissions: ['platform:admin', 'bot:admin', 'bot-permission:ban_members'] });
    const ingress = new CapabilityIngress();
    const turnWith = (bot: TurnContextState['bot'], senderStanding?: 'admin' | 'member') => {
      const turn = accessTurn('qq', ['user'], 'group', bot);
      return senderStanding ? { ...turn, principal: { ...turn.principal, platform: { standing: senderStanding } } } : turn;
    };
    const names = async (turn: ReturnType<typeof turnWith>) =>
      (await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn })).tools.map(tool => tool.name);
    const botAdmin = { platform: { standing: 'admin' as const, permissions: ['ban_members'] } };
    expect(await names(turnWith(botAdmin, 'admin'))).toEqual(['child__lookup']);
    // Sender is not a group admin; the bot lacks the permission; the member-role fact alone has no permissions; unknown fails closed.
    expect(await names(turnWith(botAdmin, 'member'))).toEqual([]);
    expect(await names(turnWith({ platform: { standing: 'admin' } }, 'admin'))).toEqual([]);
    expect(await names(turnWith({ platformRole: 'admin' }, 'admin'))).toEqual([]);
    expect(await names(turnWith({ platformRoleError: 'lookup_failed' }, 'admin'))).toEqual([]);
    // A zhin owner is not a platform admin.
    expect(await names({ ...turnWith(botAdmin), principal: { ...turnWith(botAdmin).principal, roles: ['owner', 'admin', 'trusted'] } })).toEqual([]);
    // Execution re-checks the gate with the turn facts: a capability bound for one turn cannot run under another.
    const allowed = await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: turnWith(botAdmin, 'admin') });
    const tool = allowed.tools.find(entry => entry.name === 'child__lookup')!;
    await expect(tool.execute({ value: 'ok' }, invocation())).resolves.toBeDefined();
    await fixture.mcp.stop();
  });

  it('projects an Agent-private Skill only when that Agent is selected', async () => {
    const fixture = await createFixture({ privateSkillAgent: 'planner' });
    const ingress = new CapabilityIngress();

    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId() })).skills).toEqual([]);
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: undefined, selectedAgent: 'planner' }
    )).skills).toMatchObject([{ name: 'research', agentName: 'planner' }]);
    await fixture.mcp.stop();
  });

  it('publishes platform prompt sections only to matching IM turns', async () => {
    const fixture = await createFixture({ promptPlatforms: ['github'], promptScopes: ['group'] });
    const ingress = new CapabilityIngress();

    expect((await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: accessTurn('github') }
    )).promptSections.map((section) => section.title)).toEqual(['Project rules']);
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: accessTurn('icqq') }
    )).promptSections).toEqual([]);

    for (const scope of ['private', 'channel'] as const) {
      expect((await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child, isActive: () => true, turn: accessTurn('github', ['trusted'], scope) })).promptSections).toEqual([]);
    }
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: fixture.child })).promptSections).toEqual([]);

    await fixture.mcp.stop();
  });

  it('filters Agent packages with the canonical platform and permission predicate', async () => {
    const fixture = await createFixture({ platforms: ['github'], permissions: ['role(admin)'] });
    const ingress = new CapabilityIngress();

    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: accessTurn('github') }))
      .agents).toHaveLength(0);
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: accessTurn('github', ['admin']) }))
      .agents.map((agent) => agent.name)).toEqual(['planner']);
    expect((await ingress.read({ snapshot: fixture.snapshot, owner: rootPluginId(), isActive: () => true, turn: accessTurn('icqq', ['admin']) }))
      .agents).toHaveLength(0);

    await fixture.mcp.stop();
  });
});

function omitFixtureOnly<T extends { readonly toolResult?: unknown; readonly mcpResult?: unknown; readonly localAssets?: unknown }>(access: T) {
  const { toolResult: _toolResult, ...rest } = access;
  return rest;
}

async function createFixture(access: {
  readonly localAssets?: LocalImageAssetStore;
  readonly mcpResult?: unknown;
  readonly toolResult?: unknown;
  readonly readOnly?: boolean;
  readonly platforms?: readonly string[];
  readonly scopes?: readonly ('private' | 'group' | 'channel')[];
  readonly currentConversationBotRoles?: readonly string[];
  readonly placement?: ToolDescriptor['placement'];
  readonly permissions?: readonly string[];
  readonly hidden?: boolean;
  readonly requiresApproval?: 'never' | 'on-risk' | 'once' | 'always';
  readonly tags?: readonly string[];
  readonly keywords?: readonly string[];
  readonly promptPlatforms?: readonly string[];
  readonly promptScopes?: readonly ('private' | 'group' | 'channel')[];
  readonly skillMarkdown?: string;
  readonly privateSkillAgent?: string;
} = {}) {
  const root = rootPluginId();
  const child = childPluginId(root, 'child');
  const validation = (owner: typeof root, feature: typeof agentFeatureId, name: string, source: string) => ({
    owner, feature, localName: name, source,
  });
  const tool = createCapabilitySlot({
    owner: child,
    feature: toolFeatureId,
    localName: 'lookup',
    source: '/plugins/child/tools/lookup.ts',
    definition: defineAgentTool<{ value: string }>({
      description: 'Lookup',
      ...omitFixtureOnly(access),
      requiresApproval: access.requiresApproval ?? 'never',
      execute(input) { return (access.toolResult ?? `old:${input.value}`) as string; },
    }),
  });
  const skill = createCapabilitySlot({
    owner: child,
    feature: skillFeatureId,
    localName: access.privateSkillAgent ? `agent/${access.privateSkillAgent}/research` : 'research',
    source: '/skills/research/SKILL.md',
    definition: parseSkillMarkdown(access.skillMarkdown ?? '# Research', validation(
      child,
      skillFeatureId,
      access.privateSkillAgent ? `agent/${access.privateSkillAgent}/research` : 'research',
      '/skills/research/SKILL.md',
    )),
  });
  const agent = createCapabilitySlot({
    owner: root,
    feature: agentFeatureId,
    localName: 'planner',
    source: '/agents/planner/agent.json',
    definition: parseAgentPackage({
      manifest: {
        name: 'Planner', version: '1.0.0', description: 'Planner',
        trigger_rules: { file_patterns: [], keywords: ['plan'] },
        entry_points: ['system.md', 'boundaries.md', 'conventions.md'],
        platforms: access.platforms,
        scopes: access.scopes,
        permissions: access.permissions,
      },
      files: {
        'system.md': '# Planner',
        'boundaries.md': '# Boundaries\n\nStay in scope.',
        'conventions.md': '# Conventions\n\nFollow AGENTS.md.',
      },
      workflows: [], knowledge: [],
    }, validation(
      root,
      agentFeatureId,
      'planner',
      '/agents/planner/agent.json',
    )),
  });
  const mcpSlot = createCapabilitySlot({
    owner: child,
    feature: mcpFeatureId,
    localName: 'memory',
    source: '/mcps/memory/index.ts',
    definition: defineMcp({
      create: () => ({
        listTools: () => [{ name: 'search' }],
        callTool: (_name, input) => access.mcpResult ?? input,
      }),
    }),
  });
  const promptSection = createCapabilitySlot({
    owner: root,
    feature: promptSectionFeatureId,
    localName: 'project-rules',
    source: '/prompt-sections/project-rules.ts',
    definition: defineAgentPromptSection({
      title: 'Project rules',
      content: 'Prefer repository-local conventions.',
      platforms: access.promptPlatforms,
      scopes: access.promptScopes,
    }),
  });
  const native = access.localAssets && createNativeLocalAssetsToolFeature(access.localAssets);
  const localTool = native && createCapabilitySlot({ owner: root, feature: toolFeatureId,
    localName: native.name, source: '/builtin/get_local_assets', definition: native.definition });
  const slots: readonly CapabilitySlot[] = [tool, skill, agent, mcpSlot, promptSection, ...(localTool ? [localTool] : [])];
  const journal = memoryJournalStore();
  const base = baseState(slots, journal);
  if (access.localAssets) (base.resources.get(root) as Map<string, unknown>).set(localImageAssetsToken.id, access.localAssets);
  const view = createSnapshotView(1, base);
  const mcp = await McpIndex.create([mcpSlot], view, new AbortController().signal);
  await mcp.start(new AbortController().signal);
  const snapshot = createSnapshotView(1, {
    ...base,
    projections: new Map([
      [toolFeatureId, new ToolIndex([tool, ...(localTool ? [localTool] : [])], view)],
      [skillFeatureId, new SkillIndex([skill], view)],
      [agentFeatureId, new AgentIndex([agent], view)],
      [mcpFeatureId, mcp],
      [promptSectionFeatureId, new PromptSectionIndex([promptSection], view)],
    ]),
  });
  return { snapshot, child, mcp, journal };
}

function accessTurn(platform: string, roles: readonly string[] = ['trusted'], scope: 'private' | 'group' | 'channel' = 'group', bot?: TurnContextState['bot']) {
  return createTurnIngress({
    intent: { kind: 'new' },
    identity: { rootId: 'root', generation: 1, traceId: 'trace', turnId: 'turn' },
    origin: { kind: 'im', platform, endpoint: 'bot', scope, sceneId: '100' },
    principal: { subjectId: 'trusted-user', roles },
    input: { text: 'lookup', ...(bot ? { contextState: { bot } } : {}) },
    session: { key: `im:${platform}:bot:group:100` },
    policy: { permissions: roles, unattended: false },
    capabilities: { tools: [], skills: [] },
    signal: new AbortController().signal,
    ports: { journal: { append: () => undefined } },
  });
}

function invocation() {
  return {
    signal: new AbortController().signal,
    traceId: 'trace',
    turnId: 'turn',
    sessionKey: 'session',
    origin: { kind: 'internal', source: 'test' },
    principal: { subjectId: 'user', roles: ['user'] },
    policy: { permissions: ['user'], unattended: false, network: { enabled: false } },
  } as const;
}

function principal(subjectId: string) {
  return { subjectId, roles: ['user'] } as const;
}

function externalRequest(id: string) {
  return {
    identity: { traceId: `trace-${id}`, turnId: `turn-${id}` },
    origin: { kind: 'http' as const, sessionId: 'mcp' },
    intent: { kind: 'new' as const },
    principal: { subjectId: 'mcp-client', roles: ['authenticated'] },
    input: { text: 'MCP tool request' },
    session: { key: 'mcp:stateless' },
    policy: { permissions: ['authenticated'], unattended: true },
    signal: new AbortController().signal,
    ports: {},
  };
}

function selection(mcpServers: readonly string[] = [], name = 'zhin') {
  return {
    binding: {
      name,
      providerAlias: 'provider',
      model: 'model',
      mcpServers: [...mcpServers],
    },
    mcpServers,
  };
}

function terminalEvent() {
  return {
    type: 'turn_end' as const,
    output: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  };
}


function baseState(slots: readonly CapabilitySlot[], journal = memoryJournalStore()): SnapshotState {
  const root = rootPluginId();
  const child = childPluginId(root, 'child');
  return {
    root,
    tree: new Map([
      [root, { id: root, instanceKey: 'root', packageName: '@test/root', packageRoot: '/project', children: [child] }],
      [child, { id: child, instanceKey: 'child', packageName: '@test/child', packageRoot: '/project/plugins/child', parent: root, children: [] }],
    ]),
    config: new Map([[root, {}], [child, {}]]),
    resources: new Map([[root, new Map([
      [permissionHostToken.id, new PermissionHost()],
      [turnJournalStoreToken.id, journal],
    ])], [child, new Map()]]),
    capabilities: new Map(slots.map((slot) => [slot.id, slot])),
    projections: new Map(),
  };
}

function memoryJournalStore() {
  const events: import('@zhin.js/ai/agent-stream').AgentRunEvent[] = [];
  return {
    events,
    append: (event: import('@zhin.js/ai/agent-stream').AgentRunEvent) => { events.push(event); },
    replay: async (run: import('@zhin.js/ai/agent-stream').AgentRunIdentity, after = 0) =>
      events.filter((event) => event.run.sessionId === run.sessionId
        && event.run.turnId === run.turnId && event.sequence > after),
    listRuns: async () => [],
  };
}

function stateFrom(snapshot: RuntimeSnapshot): SnapshotState {
  return {
    root: snapshot.root,
    tree: snapshot.tree,
    config: snapshot.config,
    resources: snapshot.resources,
    capabilities: snapshot.capabilities,
    projections: snapshot.projections,
  };
}

async function stateWithModelEngine(snapshot: RuntimeSnapshot, run: Parameters<typeof stateWithEngine>[1], agent: ZhinAgent): Promise<SnapshotState> {
  const state = stateWithEngine(snapshot, run);
  const root = new Map(state.resources.get(state.root));
  root.set(turnModelPortToken.id, { acquire: () => testAgentModels(agent) });
  return { ...state, resources: new Map(state.resources).set(state.root, root) };
}

function stateWithEngine(
  snapshot: RuntimeSnapshot,
  run: import('../../src/plugin-runtime/agent-runtime.js').AgentTurnExecutor,
): SnapshotState {
  const state = stateFrom(snapshot);
  const rootResources = new Map(state.resources.get(state.root));
  rootResources.set(agentTurnEngineToken.id, Object.freeze({ run }));
  return { ...state, resources: new Map(state.resources).set(state.root, rootResources) };
}

describe('durable final reply delivery', () => {
  it.each(['sandbox', 'icqq'])('records only scoped Sandbox terminal output through the actual %s runtime without altering delivery', async adapter => {
    const fixture = await createFixture(), directory = await mkdtemp(join(tmpdir(), 'zhin-runtime-results-'));
    const journal = new FileJournalStore(directory), sends = vi.fn(async () => ({ status: 'failed' as const, code: 'offline', retryable: true }));
    const conversation = { endpoint: { adapter, id: 'canonical' }, kind: 'group' as const, id: 'room' };
    const mutableOrigin = { kind: 'im' as const, platform: adapter, endpoint: 'bot', scope: 'group' as const, sceneId: 'room', conversation: structuredClone(conversation) };
    sends.mockImplementation(async () => { mutableOrigin.conversation.endpoint.id = 'caller-mutated'; return { status: 'failed', code: 'offline', retryable: true }; });
    const state = stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      await turn.ports.reply!.send([{ type: 'text', content: 'progress only' }]);
      yield { ...terminalEvent(), output: [{ type: 'text' as const, content: 'final durable result' }] };
      return { project: async () => { await turn.ports.reply!.send([{ type: 'text', content: 'final durable result' }]); } };
    });
    state.resources.get(state.root)!.set(turnJournalStoreToken.id, journal);
    const snapshots = new SnapshotStore(state), runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(snapshots);
    const sessionKey = 'sandbox:bot:group:room';
    try {
      const outcome = await runtime.execute(fixture.child, { ...externalRequest('offline'),
        origin: mutableOrigin,
        // ADR 0044: sandbox behaviour follows the declared `runtime.sandbox` capability, not the platform name.
        input: { platformCapabilities: { has: (path: string) => adapter === 'sandbox' && path === 'runtime.sandbox' } },
        session: { key: sessionKey }, policy: { permissions: ['authenticated'], unattended: false }, ports: { reply: { send: sends } },
      }, selection([]));
      expect(outcome.status).toBe('completed'); expect(sends).toHaveBeenCalledTimes(2);
      const recovered = await new FileJournalStore(directory).listResults(sessionKey, 'mcp-client', conversation);
      if (adapter === 'sandbox') {
        expect(recovered).toMatchObject([{ message: 'final durable result', deliveries: [{ status: 'not_sent', code: 'offline' }] }]);
        expect(recovered[0]?.deliveries).toHaveLength(1);
      } else {
        expect(recovered).toEqual([]);
        const runs = await journal.listRuns(sessionKey);
        const events = await journal.replay(runs[0]!.run);
        expect(events.find(event => event.type === 'message.completed')?.data).not.toHaveProperty('resources');
      }
    } finally { await fixture.mcp.stop(); await snapshots.close(); await rm(directory, { recursive: true, force: true }); }
  });
});

describe('automatic usage logs (#957)', () => {
  it.each(['private', 'group', 'channel'] as const)('uses the canonical %s scene in logs', async scope => {
    const fixture = await createFixture();
    const info = vi.spyOn(getLogger('ai.usage'), 'info').mockImplementation(() => undefined);
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      await runtime.execute(fixture.child, { ...externalRequest(scope),
        origin: { kind: 'im', platform: 'qq', endpoint: 'bot', scope, sceneId: 'scene' } }, selection([]));
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0]![0])).toContain(`scene: qq/${scope}`);
    } finally { info.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });

  it.each(['completed', 'failed', 'cancelled'] as const)('logs one %s summary without requiring a trace archive', async status => {
    const fixture = await createFixture();
    const logger = getLogger('ai.usage');
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const debug = vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () {
      yield { type: 'usage', provider: 'provider', model: 'model', durationMs: 20, stopReason: 'stop',
        usage: { promptTokens: 100, completionTokens: 10, totalTokens: 110, cacheReadTokens: 60, cacheWriteTokens: 0 } };
      if (status === 'failed') throw new Error('PRIVATE-ERROR-BODY');
      if (status === 'cancelled') yield { type: 'turn_cancelled', code: 'cancelled', reason: 'PRIVATE-REASON' };
      else yield terminalEvent();
    }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    runtime.attach(store);
    try {
      await runtime.execute(fixture.child, { ...externalRequest('usage'), input: { text: 'PRIVATE-USER-BODY' } }, selection([]));
      expect(info).toHaveBeenCalledTimes(1);
      const line = String(info.mock.calls[0]![0]);
      expect(line).toContain(`status: ${status}`);
      expect(line).toContain('input: 100');
      expect(line).toContain('cache_read: 60');
      expect(line).toContain('cache_write: 0');
      expect(line).toContain('calls: 1');
      expect(line).toContain('model: provider/model');
      expect(line).not.toMatch(/PRIVATE|\n/);
    } finally { info.mockRestore(); debug.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });

  it('keeps execution successful and saves its trace when a log transport throws', async () => {
    const fixture = await createFixture();
    const info = vi.spyOn(getLogger('ai.usage'), 'info').mockImplementation(() => { throw new Error('transport down'); });
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); }));
    const save = vi.fn(async () => undefined);
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator(), turnTraceStore: {
      save, list: async () => [], latest: async () => undefined, find: async () => undefined,
    } }); runtime.attach(store);
    try {
      expect((await runtime.execute(fixture.child, externalRequest('log-fail'), selection([]))).status).toBe('completed');
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0]).toEqual([expect.objectContaining({ termination: { status: 'completed' } })]);
    }
    finally { info.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });
});


describe('structured usage persistence', () => {
  it.each([false, true])('records usage with INFO disabled; store failure=%s never changes outcome', async failing => {
    const fixture = await createFixture();
    const logger = getLogger('ai.usage');
    const enabled = vi.spyOn(logger, 'isLevelEnabled').mockReturnValue(false);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const save = vi.fn(async (_record: unknown) => { if (failing) throw new Error('PRIVATE DB FAILURE'); });
    const state = stateWithEngine(fixture.snapshot, async function* () {
      yield { type: 'usage', provider: 'p', model: 'm', usage: { promptTokens: 9, completionTokens: 1, totalTokens: 10 } };
      yield terminalEvent();
    });
    const root = new Map(state.resources.get(state.root));
    root.set(agentUsageStoreToken.id, { save });
    const store = new SnapshotStore({ ...state, resources: new Map(state.resources).set(state.root, root) });
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      expect((await runtime.execute(fixture.child, { ...externalRequest('persist'), input: { text: 'PRIVATE CHAT BODY' } }, selection([]))).status).toBe('completed');
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]![0]).toMatchObject({ turn: { status: 'completed', call_count: 1 }, calls: [{ input_tokens: 9, output_tokens: 1 }] });
      expect(JSON.stringify(save.mock.calls)).not.toContain('PRIVATE');
      expect(JSON.stringify(error.mock.calls)).not.toContain('PRIVATE');
      expect(error).toHaveBeenCalledTimes(failing ? 1 : 0);
    } finally { enabled.mockRestore(); error.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });
});

describe('structured usage persistence through the installed SQLite store (#1250 usage-store-never-written)', () => {
  it('writes agent_usage_turns / agent_usage_calls from a real turn, reading the Root-private store as Runtime Roots resolve it', async () => {
    const fixture = await createFixture();
    const dir = await mkdtemp(join(tmpdir(), 'zhin-usage-sqlite-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'usage.sqlite') });
    const scope = new Scope(rootPluginId());
    const lifecycle = new DisposeStack(), handoff = new GenerationHandoffStack();
    scope.provide(databaseRootHostToken, host);
    handoff.add({ activateNext: () => host.start() });
    installAgentPersistence({ resources: scope, handoff, lifecycle, admission: { onActivate: () => () => undefined } as never }, {
      agent: { markMemoryPersistenceReady: vi.fn() }, semanticMemory: null,
      schedule: { start: vi.fn(async () => undefined), store: { activateDatabase: vi.fn(async () => undefined) },
        history: { activateRepository: vi.fn(), housekeeping: vi.fn() } },
    } as never, { sessions: { useDatabase: false }, usage: { retentionDays: 30 } } as never);
    scope.seal(); lifecycle.seal(); handoff.seal();
    await handoff.activateNext(new AbortController().signal);
    const state = stateWithEngine(fixture.snapshot, async function* () {
      yield { type: 'usage', provider: 'p', model: 'm', usage: { promptTokens: 7, completionTokens: 3, totalTokens: 10 } };
      yield terminalEvent();
    });
    // Same resolver shape as RootRuntime: Root-private tokens are only readable through the Root Scope.
    const store = new SnapshotStore(state, undefined, undefined,
      (_state, root, token) => scope.has(token) ? scope.use(token) : state.resources.get(root)?.get(token.id));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      expect((await runtime.execute(fixture.child, externalRequest('sqlite-usage'), selection([]))).status).toBe('completed');
      const turns = await host.models.get('agent_usage_turns')!.select();
      const calls = await host.models.get('agent_usage_calls')!.select();
      expect(turns).toHaveLength(1);
      expect(turns[0]).toMatchObject({ status: 'completed', call_count: 1 });
      expect(calls).toMatchObject([{ provider: 'p', model: 'm', input_tokens: 7, output_tokens: 3, total_tokens: 10 }]);
    } finally {
      await fixture.mcp.stop(); await store.close(); await lifecycle.dispose(); await host.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes each perception request as its own call row; an estimate is stored as unknown (#1250)', async () => {
    const { perceptionUsageEvent } = await import('../../src/plugin-runtime/full-agent-turn-engine.js');
    const fixture = await createFixture();
    const dir = await mkdtemp(join(tmpdir(), 'zhin-usage-perception-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'usage.sqlite') });
    const scope = new Scope(rootPluginId());
    const lifecycle = new DisposeStack(), handoff = new GenerationHandoffStack();
    scope.provide(databaseRootHostToken, host);
    handoff.add({ activateNext: () => host.start() });
    installAgentPersistence({ resources: scope, handoff, lifecycle, admission: { onActivate: () => () => undefined } as never }, {
      agent: { markMemoryPersistenceReady: vi.fn() }, semanticMemory: null,
      schedule: { start: vi.fn(async () => undefined), store: { activateDatabase: vi.fn(async () => undefined) },
        history: { activateRepository: vi.fn(), housekeeping: vi.fn() } },
    } as never, { sessions: { useDatabase: false }, usage: { retentionDays: 30 } } as never);
    scope.seal(); lifecycle.seal(); handoff.seal();
    await handoff.activateNext(new AbortController().signal);
    const state = stateWithEngine(fixture.snapshot, async function* () {
      yield perceptionUsageEvent({ kind: 'image', provider: 'svc-a', model: 'primary', status: 'failed',
        usage: { prompt_tokens: 1_050, completion_tokens: 0, total_tokens: 1_050 }, usageReported: false, durationMs: 4 });
      yield perceptionUsageEvent({ kind: 'image', provider: 'svc-b', model: 'backup', status: 'completed',
        usage: { prompt_tokens: 300, completion_tokens: 12, total_tokens: 312 }, usageReported: true, durationMs: 9 });
      yield { type: 'usage', provider: 'p', model: 'm', usage: { promptTokens: 7, completionTokens: 3, totalTokens: 10 } };
      yield terminalEvent();
    });
    const store = new SnapshotStore(state, undefined, undefined,
      (_state, root, token) => scope.has(token) ? scope.use(token) : state.resources.get(root)?.get(token.id));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      expect((await runtime.execute(fixture.child, externalRequest('sqlite-perception'), selection([]))).status).toBe('completed');
      const turns = await host.models.get('agent_usage_turns')!.select();
      const calls = (await host.models.get('agent_usage_calls')!.select()).sort((a, b) => Number(a.call_index) - Number(b.call_index));
      expect(turns[0]).toMatchObject({ call_count: 3 });
      expect(calls).toMatchObject([
        { provider: 'svc-a', model: 'primary', stop_reason: 'error', input_tokens: null, output_tokens: null, total_tokens: null },
        { provider: 'svc-b', model: 'backup', stop_reason: 'stop', input_tokens: 300, output_tokens: 12, total_tokens: 312 },
        { provider: 'p', model: 'm', input_tokens: 7, output_tokens: 3, total_tokens: 10 },
      ]);
    } finally {
      await fixture.mcp.stop(); await store.close(); await lifecycle.dispose(); await host.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('a lease whose usage store cannot be read fails inside the turn, and the trace is still finalized (#1250)', async () => {
    const fixture = await createFixture();
    const state = stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); });
    const store = new SnapshotStore(state, undefined, undefined, (_state, _root, token) => {
      if (token.id === 'zhin.agent.usage-store') throw new Error('lease is no longer readable');
      return state.resources.get(_root)?.get(token.id);
    });
    const finalize = vi.spyOn(TurnTraceCollector.prototype, 'finalize');
    const info = vi.spyOn(getLogger('ai.usage'), 'isLevelEnabled').mockReturnValue(true);
    const logged = vi.spyOn(getLogger('ai.usage'), 'info').mockImplementation(() => undefined);
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      await expect(runtime.execute(fixture.child, externalRequest('unreadable-store'), selection([]))).rejects.toThrow('lease is no longer readable');
      expect(finalize).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    } finally { finalize.mockRestore(); info.mockRestore(); logged.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });

  it('warns once, with the reason, when the generation provides no usage store', async () => {
    const fixture = await createFixture();
    const warn = vi.spyOn(getLogger('ai.usage'), 'warn').mockImplementation(() => undefined);
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); }));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    try {
      await runtime.execute(fixture.child, externalRequest('no-store-1'), selection([]));
      await runtime.execute(fixture.child, externalRequest('no-store-2'), selection([]));
      const lines = warn.mock.calls.map(call => String(call[0])).filter(line => line.includes('usage_store'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('status: unavailable');
      expect(lines[0]).toMatch(/SQLite/);
    } finally { warn.mockRestore(); await fixture.mcp.stop(); await store.close(); }
  });
});

describe('AgentRuntime.ownsLease (#1250 第 85 批)', () => {
  function minimalState(): SnapshotState {
    const root = rootPluginId();
    return {
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'app', packageRoot: '/app', children: [] }]]),
      config: new Map(), resources: new Map([[root, new Map()]]), capabilities: new Map(), projections: new Map(),
    } as unknown as SnapshotState;
  }

  it('is true only for a lease the SnapshotStore it is attached to issued', async () => {
    const store = new SnapshotStore(minimalState());
    const other = new SnapshotStore(minimalState());
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() });
    const lease = store.acquire();
    const foreign = other.acquire();
    try {
      // Not attached to a Root yet: no lease is its own.
      expect(runtime.ownsLease(lease)).toBe(false);
      runtime.attach(store);
      expect(runtime.ownsLease(lease)).toBe(true);
      const retained = store.retain(lease);
      expect(runtime.ownsLease(retained)).toBe(true);
      retained.release();
      // Another Root's store, and a look-alike shaped like a lease on the same generation, are not.
      expect(runtime.ownsLease(foreign)).toBe(false);
      expect(runtime.ownsLease({ value: lease.value, active: true, release() {} } as never)).toBe(false);
    } finally {
      lease.release();
      foreign.release();
      await store.close();
      await other.close();
    }
  });
});

describe('turn trace persistence failures (#1250)', () => {
  it('warns with turnId, sessionKey, and error when saving the turn trace rejects asynchronously without failing the turn', async () => {
    const fixture = await createFixture();
    const warn = vi.spyOn(getLogger('AgentRuntime'), 'warn').mockImplementation(() => undefined);
    const save = vi.fn(async () => { throw new Error('disk full'); });
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); }));
    const runtime = new AgentRuntime({
      coordinator: new AgentTurnCoordinator(),
      turnTraceStore: { save, list: async () => [], latest: async () => undefined, find: async () => undefined },
    });
    runtime.attach(store);
    try {
      const outcome = await runtime.execute(fixture.child, externalRequest('trace-reject'), selection([]));
      expect(outcome.status).toBe('completed');
      expect(save).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain('turn_trace_persist');
      expect(line).toContain('status: failed');
      expect(line).toContain('turnId: turn-trace-reject');
      expect(line).toContain('sessionKey: mcp:stateless');
      expect(line).toContain('error: disk full');
    } finally {
      warn.mockRestore();
      await fixture.mcp.stop();
      await store.close();
    }
  });

  it('warns and stays non-fatal when turnTraceStore.save throws synchronously or when warn transport fails', async () => {
    const fixture = await createFixture();
    const warn = vi.spyOn(getLogger('AgentRuntime'), 'warn').mockImplementation(() => {
      throw new Error('logger transport broken');
    });
    const save = vi.fn((() => { throw new Error('sync write error'); }) as unknown as () => Promise<void>);
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* () { yield terminalEvent(); }));
    const runtime = new AgentRuntime({
      coordinator: new AgentTurnCoordinator(),
      turnTraceStore: { save, list: async () => [], latest: async () => undefined, find: async () => undefined },
    });
    runtime.attach(store);
    try {
      const outcome = await runtime.execute(fixture.child, externalRequest('trace-sync-throw'), selection([]));
      expect(outcome.status).toBe('completed');
      expect(save).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('error: sync write error');
    } finally {
      warn.mockRestore();
      await fixture.mcp.stop();
      await store.close();
    }
  });

  it('warns with the sub-turn turnId and sessionKey when a deferred sub-agent trace save rejects after the root turn ends', async () => {
    const { captureSubTurnTracing } = await import('../../src/trace/turn-trace-registry.js');
    const fixture = await createFixture();
    const warn = vi.spyOn(getLogger('AgentRuntime'), 'warn').mockImplementation(() => undefined);
    let saveCalls = 0;
    const save = vi.fn(async () => {
      saveCalls += 1;
      if (saveCalls === 2) throw new Error('sub-turn archive unavailable');
    });
    let subTurn: ReturnType<NonNullable<ReturnType<typeof captureSubTurnTracing>>['open']> | undefined;
    const store = new SnapshotStore(stateWithEngine(fixture.snapshot, async function* ({ turn }) {
      subTurn = captureSubTurnTracing(turn.identity.turnId)?.open({
        turnId: 'turn-sub-1',
        sessionKey: 'sub:session:1',
      });
      yield terminalEvent();
    }));
    const runtime = new AgentRuntime({
      coordinator: new AgentTurnCoordinator(),
      turnTraceStore: { save, list: async () => [], latest: async () => undefined, find: async () => undefined },
    });
    runtime.attach(store);
    try {
      const outcome = await runtime.execute(fixture.child, externalRequest('trace-sub-parent'), selection([]));
      expect(outcome.status).toBe('completed');
      expect(subTurn).toBeDefined();
      subTurn!.close({ status: 'completed' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(save).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain('turn_trace_persist');
      expect(line).toContain('turnId: turn-sub-1');
      expect(line).toContain('sessionKey: sub:session:1');
      expect(line).toContain('error: sub-turn archive unavailable');
    } finally {
      warn.mockRestore();
      await fixture.mcp.stop();
      await store.close();
    }
  });
});

describe('delegated turn allowance (A2A caller grant)', () => {
  const unlimited = { begin: async () => undefined };
  const lookup = (id: string) => anthropicMessages.reply({ toolCalls: [{ id, name: 'child__lookup', arguments: { value: id } }], usage: { input: 100, output: 10 } });

  /** One turn of the real engine whose model keeps calling `child__lookup`. */
  async function run(allowance: TurnAllowancePolicy | undefined, options: { readOnly?: boolean; replies?: number; session?: boolean; final?: string; config?: Record<string, unknown> } = {}) {
    const fixture = await createFixture({ ...(options.readOnly === undefined ? {} : { readOnly: options.readOnly }) });
    const h = createProviderHarness({ sdk: 'anthropic', meter: meterTurnAllowance(unlimited) });
    for (let index = 0; index < (options.replies ?? 3); index += 1) h.reply(lookup(`call-${index}`));
    h.reply(anthropicMessages.reply({ text: options.final ?? 'Final answer.', usage: { input: 100, output: 10 } }));
    const agent = createTestZhinAgent({ runtime: h.runtime, alias: h.alias, model: h.modelId,
      config: { outputSchema: false, maxIterations: 8, deferredTools: { alwaysLoadedTools: ['child__lookup'] }, ...options.config }, events: undefined });
    agent.markMemoryPersistenceReady();
    const host = asPrivate(agent);
    const engine = createFullAgentTurnEngine({ host, core: new AgentCore(DEFAULT_AGENT_CORE_CONFIG, createDefaultAgentCoreDeps()),
      sessionSystem: host.sessionSystem, contextSystem: host.contextSystem });
    const store = new SnapshotStore(await stateWithModelEngine(fixture.snapshot, context => engine.run(context), agent));
    const runtime = new AgentRuntime({ coordinator: new AgentTurnCoordinator() }); runtime.attach(store);
    const request = externalRequest('allowance');
    const events: string[] = [];
    try {
      const outcome = await runtime.execute(fixture.child, { ...request, input: { text: 'Look things up.' },
        policy: { ...request.policy, ...(options.session ? { conversationPersistence: 'session' as const } : {}), ...(allowance ? { allowance } : {}) } }, selection([]), event => {
        events.push(event.type === 'tool_denied' ? `${event.type}:${event.policy}` : event.type);
      });
      return { outcome, events, requests: h.requests, tools: (h.requests[0]?.body.tools ?? []).map((tool: { name: string }) => tool.name) as string[] };
    } finally { await agent.dispose(); await fixture.mcp.stop(); await store.close(); }
  }

  it('leaves a turn without an allowance as it was', async () => {
    const { outcome, requests, tools } = await run(undefined);
    expect(outcome.status, JSON.stringify(outcome)).toBe('completed');
    expect(outcome.allowanceUse).toBeUndefined();
    expect(requests).toHaveLength(4);
    expect(tools).toContain('lookup');
  });

  it('gives the turn only the granted tools and refuses a call to any other', async () => {
    expect((await run({ tools: only(['child__lookup']) })).tools).toContain('lookup');
    expect((await run({ tools: ALL })).tools).toContain('lookup');
    for (const tools of [NONE, only(['other'])]) {
      const refused = await run({ tools }, { replies: 1 });
      expect(refused.tools).not.toContain('lookup');
      expect(refused.events).not.toContain('tool_result');
    }
  });

  it('stops before the model request that would pass modelCalls and reports the real use', async () => {
    const { outcome, requests, events } = await run({ budget: { modelCalls: 2 } });
    expect(requests).toHaveLength(2);
    expect(outcome).toMatchObject({ status: 'budget_exceeded', budget: 'modelCalls', allowanceUse: { modelCalls: 2, tokens: 220 } });
    expect(events.at(-1)).toBe('budget_exceeded');
  });

  it('stops before the model request that would pass tokens, or never starts', async () => {
    const free = await run({ budget: { tokens: 1_000_000 } });
    expect(free.outcome).toMatchObject({ status: 'completed', allowanceUse: { modelCalls: 4, tokens: 440 } });
    const none = await run({ budget: { tokens: 10 } });
    expect(none.requests).toHaveLength(0);
    expect(none.outcome).toMatchObject({ status: 'budget_exceeded', budget: 'tokens', allowanceUse: { modelCalls: 0, tokens: 0 } });
  });

  it('ends as out of budget when the request for a missing final answer is refused', async () => {
    const empty = await run({ budget: { modelCalls: 2 } }, { replies: 1, final: '' });
    expect(empty.requests).toHaveLength(2);
    expect(empty.outcome).toMatchObject({ status: 'budget_exceeded', budget: 'modelCalls' });
    for (const autoContinue of ['off', 'on']) {
      const steps = await run({ budget: { modelCalls: 2 } }, { config: { maxIterations: 2, toolBudget: { autoContinue } } });
      expect(steps.requests).toHaveLength(2);
      expect(steps.outcome).toMatchObject({ status: 'budget_exceeded', budget: 'modelCalls' });
    }
  });

  it('starts no background history summary after a turn with a budget', async () => {
    const schedule = vi.spyOn(AgentCompactionRuntime.prototype, 'schedulePostTurnCompaction').mockReturnValue(false);
    try {
      await run(undefined, { session: true });
      expect(schedule).toHaveBeenCalledTimes(1);
      const { outcome } = await run({ budget: { modelCalls: 10 } }, { session: true });
      expect(outcome.status).toBe('completed');
      expect(schedule).toHaveBeenCalledTimes(1);
    } finally { schedule.mockRestore(); }
  });

  it('keeps the last model call for the answer instead of a history summary', async () => {
    const transform = vi.spyOn(AgentCompactionRuntime.prototype, 'transformContext');
    try {
      for (const [modelCalls, auto] of [[2, true], [1, false]] as const) {
        const { outcome } = await run({ budget: { modelCalls } }, { session: true, replies: 0 });
        expect(outcome.status).toBe('completed');
        expect(transform.mock.lastCall?.[2].compactionConfig?.auto).toBe(auto);
        expect(transform.mock.lastCall?.[2].compactionConfig?.enabled).not.toBe(false);
      }
    } finally { transform.mockRestore(); }
  });

  it('counts only tool calls that are not read-only as side effects', async () => {
    const writes = await run({ budget: { sideEffects: 1 } });
    expect(writes.events.filter(type => type === 'tool_result')).toHaveLength(1);
    expect(writes.events.filter(type => type === 'tool_denied:allowance')).toHaveLength(2);
    expect(writes.outcome).toMatchObject({ status: 'completed', allowanceUse: { sideEffects: 1 } });
    const reads = await run({ budget: { sideEffects: 0 } }, { readOnly: true });
    expect(reads.events.filter(type => type === 'tool_result')).toHaveLength(3);
  });
});
