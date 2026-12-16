import { SnapshotStore, rootPluginId } from '@zhin.js/plugin-runtime';
import { ModelAvailabilityRegistry } from '@zhin.js/ai';
import { createInferenceRuntime, normalizeProviderGraph } from '@zhin.js/ai/provider';
import { codexProvider, deepSeekProvider } from '@zhin.js/ai/providers';
import { graphFixture, context } from '../../../ai/tests/provider/fixtures.js';
import { prompt, sse } from '../../../ai/tests/providers/fixtures.js';
import { ModelRuntimeService } from '../../src/model-runtime/service.js';
import { ZhinAgent } from '../../src/zhin-agent/index.js';
import { mockCommMessage } from '../helpers/mock-comm-message.js';
import { buildAgentPromptCacheStreamOptions } from '../../src/config/zhin-agent-runtime.js';

it('omits framework cache hints when the selected Driver owns routing, preserving explicit cache disable', () => {
  const parts = { modelSdk: 'openai', provider: 'account', modelId: 'selected', label: 'chat', promptCacheRouting: 'driver' as const };
  expect(buildAgentPromptCacheStreamOptions({}, parts, {})).toEqual({ promptCache: true });
  expect(buildAgentPromptCacheStreamOptions({ promptCache: false }, parts, {})).toEqual({ promptCache: false });
});

it('enables promptCache by default for google and deepseek unless explicitly disabled', () => {
  expect(buildAgentPromptCacheStreamOptions({}, {
    modelSdk: 'google', provider: 'google', modelId: 'gemini-2.5-flash', label: 'chat',
  }, {})).toMatchObject({
    promptCache: true,
    promptCacheKey: 'zhin:chat:google:gemini-2.5-flash',
  });
  expect(buildAgentPromptCacheStreamOptions({}, {
    modelSdk: 'deepseek', provider: 'deepseek', modelId: 'deepseek-chat', label: 'orchestrator',
  }, {})).toMatchObject({
    promptCache: true,
    promptCacheKey: 'zhin:orchestrator:deepseek:deepseek-chat',
  });
  expect(buildAgentPromptCacheStreamOptions({ promptCache: false }, {
    modelSdk: 'google', provider: 'google', modelId: 'gemini-2.5-flash', label: 'chat',
  }, {})).toEqual({ promptCache: false });
});

it('runs the main Agent through Codex without sending generic cache key or retention overrides', async () => {
  const original = graphFixture();
  const graph = normalizeProviderGraph({ ...original,
    services: { service: { ...original.services.service, driver: { id: codexProvider.id, owner: 'root/providers', contractVersion: '1' }, options: {},
      models: { selected: { id: 'selected', kinds: ['language'], protocol: 'codex-responses', input: ['text'], streaming: true } } } },
    accounts: { account: { ...original.accounts.account, authentication: { method: 'oauth' } } },
    profiles: { text: { ...original.profiles.text, model: 'selected' } }, purposes: { defaults: { chat: 'text' } },
  });
  const root = rootPluginId(), snapshots = new SnapshotStore({ root, tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]), resources: new Map(), config: new Map(), capabilities: new Map(), projections: new Map() });
  const lease = snapshots.acquire(), bodies: Record<string, unknown>[] = [];
  const runtime = new ModelRuntimeService({ rootId: 'root', hostOwnerId: context.hostOwnerId, context: () => context,
    inferenceFactory: () => createInferenceRuntime({ repository: { readGraph: async () => graph },
      drivers: { acquire: async () => ({ reference: graph.services.service.driver, definition: codexProvider, release() {} }) },
      credentials: () => ({ bindRequest: (input: { request: Request }) => input.request, authorize: async () => ({ token: 'synthetic-key', revision: '1', headers: {} }) }),
      fetch: () => async (url, init) => { bodies.push(await new Request(url, init).json()); return sse([
        { type: 'response.created', response: { id: 'response-local', created_at: 1, model: 'selected' } },
        { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'message-local' } },
        { type: 'response.output_text.delta', item_id: 'message-local', output_index: 0, content_index: 0, delta: 'answer' },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'message-local' } },
        { type: 'response.completed', response: { usage: { input_tokens: 20, output_tokens: 4 } } },
      ]); } }) });
  const models = await runtime.acquireForContext({ lease, snapshots, context });
  const agent = new ZhinAgent({ config: { outputSchema: false } });
  try {
    expect(models.chat.model.promptCacheRouting).toBe('driver');
    await agent.processTurn({ content: 'Synthetic question', message: mockCommMessage(), configuration: { models }, tools: [] });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ model: 'selected', store: false });
    expect(bodies[0].prompt_cache_key).toMatch(/^[a-f0-9]{64}$/u);
    expect(bodies[0]).not.toHaveProperty('prompt_cache_retention');
  } finally { await agent.dispose(); await models.release(); lease.release(); runtime.dispose(); }
});

it('prunes unsupported DeepSeek request options when falling back at request time to real Codex driver', async () => {
  const original = graphFixture();
  const graph = normalizeProviderGraph({
    ...original,
    services: {
      deepseek: {
        ...original.services.service,
        id: 'deepseek',
        driver: { id: deepSeekProvider.id, owner: 'root/providers', contractVersion: '1' },
        options: { baseUrl: 'https://api.deepseek.com/v1' },
        models: {
          'deepseek-chat': { id: 'deepseek-chat', kinds: ['language'], protocol: 'openai-chat', input: ['text'], streaming: true },
        },
      },
      codex: {
        ...original.services.service,
        id: 'codex',
        driver: { id: codexProvider.id, owner: 'root/providers', contractVersion: '1' },
        options: {},
        models: {
          'codex-fallback': { id: 'codex-fallback', kinds: ['language'], protocol: 'codex-responses', input: ['text'], streaming: true },
        },
      },
    },
    accounts: {
      'deepseek-acct': { ...original.accounts.account, id: 'deepseek-acct', serviceId: 'deepseek', authentication: { method: 'api-key' } },
      'codex-acct': { ...original.accounts.account, id: 'codex-acct', serviceId: 'codex', authentication: { method: 'oauth' } },
    },
    profiles: {
      primary: { ...original.profiles.text, id: 'primary', accountId: 'deepseek-acct', model: 'deepseek-chat', parameters: { maxRetries: 0 } },
      backup: { ...original.profiles.text, id: 'backup', accountId: 'codex-acct', model: 'codex-fallback', parameters: { maxRetries: 0 } },
    },
    purposes: { defaults: { chat: 'primary', chatFallbacks: ['backup'] } },
  });
  const root = rootPluginId();
  const snapshots = new SnapshotStore({
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]),
    resources: new Map(),
    config: new Map(),
    capabilities: new Map(),
    projections: new Map(),
  });
  const lease = snapshots.acquire();
  const registry = new ModelAvailabilityRegistry({ now: () => 0 });
  const codexBodies: Record<string, unknown>[] = [];
  const runtime = new ModelRuntimeService({
    rootId: 'root',
    hostOwnerId: context.hostOwnerId,
    context: () => context,
    modelAvailability: registry,
    inferenceFactory: () => createInferenceRuntime({
      repository: { readGraph: async () => graph },
      drivers: {
        acquire: async ({ service }) => ({
          reference: service.driver,
          definition: service.driver.id === codexProvider.id ? codexProvider : deepSeekProvider,
          release() {},
        }),
      },
      credentials: () => ({
        bindRequest: (input: { request: Request }) => input.request,
        authorize: async () => ({ token: 'synthetic-key', revision: '1', headers: {} }),
      }),
      fetch: () => async (url, init) => {
        const req = new Request(url, init);
        if (new URL(req.url).hostname === 'api.deepseek.com') {
          return new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), {
            status: 402,
            headers: { 'content-type': 'application/json' },
          });
        }
        codexBodies.push(await req.json());
        return sse([
          { type: 'response.created', response: { id: 'resp-fallback', created_at: 1, model: 'codex-fallback' } },
          { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg-fallback' } },
          { type: 'response.output_text.delta', item_id: 'msg-fallback', output_index: 0, content_index: 0, delta: 'fallback-ok' },
          { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg-fallback' } },
          { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 3 } } },
        ]);
      },
    }),
  });
  const models = await runtime.acquireForContext({ lease, snapshots, context });
  try {
    const reply = await models.chat.completion.complete(
      models.chat.model,
      prompt,
      {
        temperature: 0.7,
        maxTokens: 1024,
        promptCache: true,
        promptCacheKey: 'zhin:chat:deepseek:deepseek-chat',
        promptCacheRetention: 'in_memory',
      },
    );
    expect(reply.content).toEqual([{ type: 'text', text: 'fallback-ok' }]);
    expect(codexBodies).toHaveLength(1);
    expect(codexBodies[0]).toMatchObject({ model: 'codex-fallback', store: false });
    expect(codexBodies[0]).not.toHaveProperty('temperature');
    expect(codexBodies[0]).not.toHaveProperty('max_output_tokens');
    expect(codexBodies[0]).not.toHaveProperty('prompt_cache_retention');
    expect(codexBodies[0].prompt_cache_key).toMatch(/^[a-f0-9]{64}$/u);
    expect(models.modelFallbacks?.()).toEqual([expect.objectContaining({
      phase: 'request',
      reason: 'billing',
      from: expect.objectContaining({ model: 'deepseek-chat' }),
      to: expect.objectContaining({ model: 'codex-fallback' }),
    })]);
  } finally {
    await models.release();
    lease.release();
    runtime.dispose();
  }
});
