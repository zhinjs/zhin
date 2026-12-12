import {
  createLlmMessageProjection,
  createUserMessage,
  fallbackTranscriptFit,
  ModelAvailabilityRegistry,
  type Context,
  type Model,
} from '@zhin.js/ai';
import {
  createInferenceRuntime,
  defineProvider,
  normalizeProviderGraph,
  ProviderError,
  type ExecutionBinding,
  type InferenceClient,
  type ProviderDefinition,
  type ProviderExecution,
} from '@zhin.js/ai/provider';
import {
  anthropicProvider,
  codexProvider,
  deepSeekProvider,
  googleProvider,
  openAiCompatibleProvider,
  openAiProvider,
} from '@zhin.js/ai/providers';
import { SnapshotStore, rootPluginId, type SnapshotState } from '@zhin.js/plugin-runtime';
import { assistant, context, graphFixture, HOST } from '../../../ai/tests/provider/fixtures.js';
import { buildAgentPromptCacheStreamOptions } from '../../src/config/zhin-agent-runtime.js';
import {
  createInvocationCompletion,
  invocationModel,
  resolveModelDescriptor,
  type ModelDescriptorTraits,
  type ResolvedModelDescriptor,
} from '../../src/model-runtime/index.js';
import { ModelRuntimeService } from '../../src/model-runtime/service.js';
import { resolvePurposeExecution } from '../../src/model-runtime/purpose-fallback.js';
import { createEngagementJudgeMember } from '../../src/plugin-runtime/ingress/ambient-engagement.js';

function makeSnapshots() {
  const root = rootPluginId();
  const state: SnapshotState = {
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]),
    resources: new Map(),
    config: new Map(),
    capabilities: new Map(),
    projections: new Map(),
  };
  return new SnapshotStore(state);
}

function makeBinding(overrides: Readonly<{
  driverId?: string;
  serviceOptions?: Record<string, unknown>;
  model?: Partial<ExecutionBinding['model']>;
  parameters?: Record<string, unknown>;
  accountId?: string;
  profileId?: string;
  profileLabel?: string;
}> = {}): ExecutionBinding {
  const base = graphFixture();
  const modelId = overrides.model?.id ?? base.services.service.models.text.id;
  const model: ExecutionBinding['model'] = Object.freeze({
    ...base.services.service.models.text,
    ...overrides.model,
    id: modelId,
  });
  const service: ExecutionBinding['service'] = Object.freeze({
    ...base.services.service,
    driver: Object.freeze({
      ...base.services.service.driver,
      id: overrides.driverId ?? base.services.service.driver.id,
    }),
    options: (overrides.serviceOptions ?? {}) as ExecutionBinding['service']['options'],
    models: Object.freeze({ [modelId]: model }),
  });
  const account: ExecutionBinding['account'] = Object.freeze({
    ...base.accounts.account,
    ...(overrides.accountId ? { id: overrides.accountId } : {}),
  });
  const profile: ExecutionBinding['profile'] = Object.freeze({
    ...base.profiles.text,
    ...(overrides.profileId ? { id: overrides.profileId } : {}),
    ...(overrides.profileLabel ? { label: overrides.profileLabel } : {}),
    accountId: account.id,
    model: modelId,
    parameters: (overrides.parameters ?? {}) as ExecutionBinding['profile']['parameters'],
  });
  return Object.freeze({ graphRevision: 1, service, account, profile, model });
}

describe('Phase 3B: ResolvedModelDescriptor & trait preservation', () => {
  it('propagates sdk, compat, promptCacheRouting, contextWindow, maxTokens, reasoning, provider, id, and api from binding + traits', () => {
    const binding = makeBinding({
      driverId: 'openai-compatible',
      accountId: 'gateway-acct',
      profileId: 'chat-prof',
      profileLabel: 'Gateway Chat',
      serviceOptions: {
        baseUrl: 'https://gateway.example.com/v1',
        compat: { supportsDeveloperRole: false, promptCacheKey: true, includeUsage: false },
      },
      model: {
        id: 'custom-reasoning-model',
        protocol: 'openai-chat',
        kinds: ['language'],
        input: ['text', 'image'],
        streaming: true,
        toolCalling: true,
        thinking: true,
        contextWindow: 131_072,
        maxOutputTokens: 16_384,
      },
      parameters: { maxOutputTokens: 4096, thinkingLevel: 'medium' },
    });
    const traits: ModelDescriptorTraits = {
      promptFamily: 'openai-compatible',
      promptCacheRouting: 'driver',
      midConversationSystem: 'none',
      nativeDeferredTools: false,
      executionPolicy: { maxRetries: 2, requestTimeoutMs: 15_000 },
    };

    const descriptor: ResolvedModelDescriptor = resolveModelDescriptor(binding, traits);
    const viaInvocation: Model = invocationModel(binding, traits);

    expect(descriptor).toEqual(viaInvocation);
    expect(descriptor).toMatchObject({
      id: 'custom-reasoning-model',
      name: 'Gateway Chat',
      provider: 'gateway-acct',
      api: 'provider',
      sdk: 'openai-compatible',
      promptFamily: 'openai-compatible',
      compat: { supportsDeveloperRole: false, promptCacheKey: true, includeUsage: false },
      baseUrl: 'https://gateway.example.com/v1',
      midConversationSystem: 'none',
      promptCacheRouting: 'driver',
      nativeDeferredTools: false,
      executionPolicy: { maxRetries: 2, requestTimeoutMs: 15_000 },
      contextWindow: 131_072,
      maxTokens: 4096,
      reasoning: true,
      thinkingLevel: 'medium',
      input: ['text', 'image'],
    });
    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(descriptor.compat)).toBe(true);

    // Downstream consumers receive accurate sdk, compat, and cache routing metadata.
    const cacheOpts = buildAgentPromptCacheStreamOptions({}, {
      modelSdk: descriptor.sdk,
      promptCacheRouting: descriptor.promptCacheRouting,
      provider: descriptor.provider,
      modelId: descriptor.id,
      label: 'chat',
    });
    expect(cacheOpts).toEqual({ promptCache: true });

    const project = createLlmMessageProjection(descriptor);
    const projected = project([{ role: 'event', kind: 'member_joined', name: 'alice joined', timestamp: 1 }]);
    expect(projected[0]).toMatchObject({ role: 'user' });
  });

  it('fills omitted contextWindow, maxTokens, reasoning, and input from model capability catalog while honoring explicit overrides', () => {
    const omittedBinding = makeBinding({
      driverId: 'anthropic',
      model: {
        id: 'claude-sonnet-4-5',
        protocol: 'anthropic-messages',
        kinds: ['language'],
        toolCalling: true,
        input: undefined,
        thinking: undefined,
        contextWindow: undefined,
        maxOutputTokens: undefined,
      },
    });
    const fromCatalog = resolveModelDescriptor(omittedBinding);
    expect(fromCatalog).toMatchObject({
      sdk: 'anthropic',
      promptFamily: 'anthropic',
      nativeDeferredTools: true,
      contextWindow: 200_000,
      maxTokens: 64_000,
      reasoning: true,
      input: ['text', 'image'],
    });

    // Explicit model definition and profile parameters beat catalog defaults.
    const overriddenBinding = makeBinding({
      driverId: 'anthropic',
      model: {
        id: 'claude-sonnet-4-5',
        protocol: 'anthropic-messages',
        kinds: ['language'],
        toolCalling: true,
        input: ['text'],
        thinking: false,
        contextWindow: 64_000,
        maxOutputTokens: 4096,
      },
      parameters: { maxOutputTokens: 1024 },
    });
    const overridden = resolveModelDescriptor(overriddenBinding);
    expect(overridden).toMatchObject({
      contextWindow: 64_000,
      maxTokens: 1024,
      reasoning: false,
      input: ['text'],
    });

    // Explicit traits override binding/catalog when provided.
    const fromTraits = resolveModelDescriptor(overriddenBinding, {
      sdk: 'openai-compatible',
      promptFamily: 'openai-compatible',
      compat: { structuredOutput: 'prompt' },
      promptCacheRouting: 'driver',
      contextWindow: 32_000,
      maxTokens: 2048,
      reasoning: true,
    });
    expect(fromTraits).toMatchObject({
      sdk: 'openai-compatible',
      promptFamily: 'openai-compatible',
      compat: { structuredOutput: 'prompt' },
      promptCacheRouting: 'driver',
      contextWindow: 32_000,
      maxTokens: 2048,
      reasoning: true,
    });
  });

  it('derives sdk, promptCacheRouting, and midConversationSystem accurately across built-in drivers', () => {
    const codex = resolveModelDescriptor(makeBinding({
      driverId: 'codex-subscription',
      model: { id: 'gpt-5-codex', protocol: 'codex-responses', kinds: ['language'], input: ['text'] },
    }));
    expect(codex).toMatchObject({ sdk: 'openai', promptFamily: 'openai', promptCacheRouting: 'driver' });

    const deepseek = resolveModelDescriptor(makeBinding({
      driverId: 'deepseek',
      serviceOptions: { baseUrl: 'https://api.deepseek.com' },
      model: { id: 'deepseek-reasoner', protocol: 'openai-chat', kinds: ['language'], input: undefined },
    }));
    expect(deepseek).toMatchObject({
      sdk: 'deepseek',
      promptFamily: 'deepseek',
      contextWindow: 128_000,
      maxTokens: 64_000,
      reasoning: true,
    });

    const ollama = resolveModelDescriptor(makeBinding({
      driverId: 'ollama',
      serviceOptions: { baseUrl: 'http://127.0.0.1:11434/v1', compat: { includeUsage: false } },
      model: { id: 'llama3.2', protocol: 'openai-chat', kinds: ['language'] },
    }));
    expect(ollama).toMatchObject({
      sdk: 'openai-compatible',
      promptFamily: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      compat: { includeUsage: false },
    });
    expect(createLlmMessageProjection(ollama)([{ role: 'event', kind: 'member_joined', name: 'alice joined', timestamp: 1 }])[0]).toMatchObject({ role: 'user' });

    const remoteOpenAiCompat = resolveModelDescriptor(makeBinding({
      driverId: 'openai-compatible',
      serviceOptions: { baseUrl: 'https://proxy.example.com/v1' },
      model: { id: 'custom-proxy', protocol: 'openai-chat', kinds: ['language'] },
    }));
    expect(createLlmMessageProjection(remoteOpenAiCompat)([{ role: 'event', kind: 'member_joined', name: 'alice joined', timestamp: 1 }])[0]).toMatchObject({
      role: 'system',
    });
  });

  it('createInvocationCompletion preserves passed traits and model instead of rebuilding a stripped model', async () => {
    const binding = makeBinding({
      driverId: 'fixture',
      model: { id: 'custom-id', protocol: 'fixture', kinds: ['language'], streaming: false },
    });
    const generate = vi.fn(async () => assistant('ok'));
    const client = {
      generate,
      stream: vi.fn(),
      list: vi.fn(),
      evaluate: vi.fn(),
      generateImage: vi.fn(),
      close: vi.fn(),
    } as unknown as InferenceClient;

    const traits: ModelDescriptorTraits = {
      sdk: 'openai',
      promptFamily: 'openai',
      compat: { supportsDeveloperRole: false },
      promptCacheRouting: 'driver',
      contextWindow: 64_000,
      maxTokens: 2048,
      reasoning: true,
    };
    const resolved = resolveModelDescriptor(binding, traits);
    const completionFromTraits = createInvocationCompletion({ binding, client, purpose: 'chat', traits });

    // Accepts the full resolved descriptor (would fail stale-reference if traits were stripped).
    const reply = await completionFromTraits.complete(resolved, { systemPrompt: '', messages: [createUserMessage('hi')] });
    expect(reply.content).toEqual([{ type: 'text', text: 'ok' }]);
    expect(generate).toHaveBeenCalledTimes(1);

    // Rejects a stripped or altered model that dropped traits/metadata before calling client.
    const stripped = resolveModelDescriptor(binding);
    await expect(completionFromTraits.complete(stripped, { systemPrompt: '', messages: [] })).rejects.toThrow(ProviderError);
    await expect(completionFromTraits.complete({ ...resolved, sdk: 'google' }, { systemPrompt: '', messages: [] })).rejects.toThrow('stale-reference');
    await expect(completionFromTraits.complete({ ...resolved, promptCacheRouting: undefined }, { systemPrompt: '', messages: [] })).rejects.toThrow('stale-reference');
    await expect(completionFromTraits.complete({ ...resolved, compat: { supportsDeveloperRole: true } }, { systemPrompt: '', messages: [] })).rejects.toThrow('stale-reference');
    expect(generate).toHaveBeenCalledTimes(1);

    // Passing `model` directly is also preserved verbatim without rebuilding a stripped descriptor.
    const customModel: Model = {
      ...resolved,
      contextWindow: 99_000,
      maxTokens: 3000,
    };
    const completionFromModel = createInvocationCompletion({ binding, client, purpose: 'summary', model: customModel });
    await completionFromModel.completeSimple(customModel, { systemPrompt: '', messages: [] });
    expect(generate).toHaveBeenCalledTimes(2);
    await expect(completionFromModel.completeSimple(resolved, { systemPrompt: '', messages: [] })).rejects.toThrow('stale-reference');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('ModelRuntimeService and resolvePurposeExecution preserve full traits across primary, fallback, summary, and perception bindings', async () => {
    const base = graphFixture();
    const owner = { rootId: 'root', ownerId: HOST, revision: 1 };
    const graph = normalizeProviderGraph({
      rootId: 'root',
      revision: 1,
      services: {
        compatSvc: {
          ...owner,
          id: 'compatSvc',
          driver: { id: openAiCompatibleProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: {
            baseUrl: 'https://compat.example.com/v1',
            compat: { promptCacheKey: true, includeUsage: false, structuredOutput: 'prompt' },
          },
          models: {
            'gpt-4o': { id: 'gpt-4o', kinds: ['language'], protocol: 'openai-chat', streaming: true, toolCalling: true },
          },
        },
        codexSvc: {
          ...owner,
          id: 'codexSvc',
          driver: { id: codexProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: {},
          models: {
            'gpt-5-codex': { id: 'gpt-5-codex', kinds: ['language'], protocol: 'codex-responses', streaming: true, toolCalling: true },
          },
        },
        anthropicSvc: {
          ...owner,
          id: 'anthropicSvc',
          driver: { id: anthropicProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: { baseUrl: 'https://api.anthropic.com/v1' },
          models: {
            'claude-sonnet-4-5': {
              id: 'claude-sonnet-4-5',
              kinds: ['language'],
              protocol: 'anthropic-messages',
              streaming: true,
              toolCalling: true,
            },
          },
        },
        googleSvc: {
          ...owner,
          id: 'googleSvc',
          driver: { id: googleProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
          models: {
            'gemini-2.5-flash': {
              id: 'gemini-2.5-flash',
              kinds: ['language'],
              protocol: 'google-generate-content',
              streaming: true,
              toolCalling: true,
            },
          },
        },
        deepseekSvc: {
          ...owner,
          id: 'deepseekSvc',
          driver: { id: deepSeekProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: { baseUrl: 'https://api.deepseek.com' },
          models: {
            'deepseek-reasoner': {
              id: 'deepseek-reasoner',
              kinds: ['language'],
              protocol: 'openai-chat',
              streaming: true,
              toolCalling: true,
            },
          },
        },
      },
      accounts: {
        compatAcct: { ...owner, id: 'compatAcct', serviceId: 'compatSvc', incarnation: '1', authentication: { method: 'api-key' } },
        codexAcct: { ...owner, id: 'codexAcct', serviceId: 'codexSvc', incarnation: '1', authentication: { method: 'oauth' } },
        anthropicAcct: { ...owner, id: 'anthropicAcct', serviceId: 'anthropicSvc', incarnation: '1', authentication: { method: 'api-key' } },
        googleAcct: { ...owner, id: 'googleAcct', serviceId: 'googleSvc', incarnation: '1', authentication: { method: 'api-key' } },
        deepseekAcct: { ...owner, id: 'deepseekAcct', serviceId: 'deepseekSvc', incarnation: '1', authentication: { method: 'api-key' } },
      },
      profiles: {
        primary: { ...owner, id: 'primary', accountId: 'compatAcct', model: 'gpt-4o', parameters: { maxRetries: 1 } },
        codexFallback: { ...owner, id: 'codexFallback', accountId: 'codexAcct', model: 'gpt-5-codex', parameters: { maxRetries: 0 } },
        anthropicFallback: { ...owner, id: 'anthropicFallback', accountId: 'anthropicAcct', model: 'claude-sonnet-4-5', parameters: { maxOutputTokens: 2048 } },
        summaryProf: { ...owner, id: 'summaryProf', accountId: 'deepseekAcct', model: 'deepseek-reasoner', parameters: {} },
        visionProf: { ...owner, id: 'visionProf', accountId: 'googleAcct', model: 'gemini-2.5-flash', parameters: {} },
      },
      purposes: {
        defaults: {
          chat: 'primary',
          chatFallbacks: ['codexFallback', 'anthropicFallback'],
          summary: 'summaryProf',
          perception: { profile: 'visionProf' },
        },
      },
    });

    const drivers: Record<string, ProviderDefinition<unknown, unknown>> = {
      [openAiCompatibleProvider.id]: openAiCompatibleProvider as ProviderDefinition<unknown, unknown>,
      [codexProvider.id]: codexProvider as ProviderDefinition<unknown, unknown>,
      [anthropicProvider.id]: anthropicProvider as ProviderDefinition<unknown, unknown>,
      [googleProvider.id]: googleProvider as ProviderDefinition<unknown, unknown>,
      [deepSeekProvider.id]: deepSeekProvider as ProviderDefinition<unknown, unknown>,
    };

    const failCompatQuota = { value: true };
    const registry = new ModelAvailabilityRegistry();
    const snapshots = makeSnapshots();
    const lease = snapshots.acquire();

    const makeExec = (binding: ExecutionBinding): ProviderExecution => ({
      language: {
        generate: async () => {
          if (binding.account.id === 'compatAcct' && failCompatQuota.value) {
            throw Object.assign(new Error('quota'), {
              statusCode: 429,
              responseBody: JSON.stringify({
                error: {
                  status: 'RESOURCE_EXHAUSTED',
                  details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }],
                },
              }),
            });
          }
          if (binding.account.id === 'codexAcct') {
            throw Object.assign(new Error('bad token'), { statusCode: 401 });
          }
          return { ...assistant(`answered:${binding.account.id}`), provider: binding.account.id };
        },
        stream: async () => (async function* () { yield { type: 'done' as const, message: assistant('stream') }; })(),
      },
    });

    const runtime = new ModelRuntimeService({
      rootId: 'root',
      hostOwnerId: HOST,
      modelAvailability: registry,
      context: () => context,
      inferenceFactory: () => createInferenceRuntime({
        repository: { readGraph: async () => graph },
        drivers: {
          acquire: async ({ service }) => {
            const baseDriver = drivers[service.driver.id]!;
            const definition: ProviderDefinition<unknown, unknown> = {
              ...baseDriver,
              createExecution: ({ binding }) => makeExec(binding),
            };
            return { reference: service.driver, definition, release() {} };
          },
        },
        credentials: () => ({ bindRequest: ({ request }) => request, authorize: async () => ({ token: 'k', headers: {}, revision: '1' }) }),
        fetch: () => async () => { throw new Error('network disabled'); },
      }),
    });

    // 1) Primary + summary + perception all receive full resolved descriptors.
    const scope = await runtime.acquireForContext({ lease, snapshots, context });
    try {
      expect(scope.chat.model).toMatchObject({
        id: 'gpt-4o',
        provider: 'compatAcct',
        api: 'provider',
        sdk: 'openai-compatible',
        promptFamily: 'openai-compatible',
        compat: { promptCacheKey: true, includeUsage: false, structuredOutput: 'prompt' },
        baseUrl: 'https://compat.example.com/v1',
        midConversationSystem: 'system',
        executionPolicy: { maxRetries: 1 },
        contextWindow: 128_000,
        maxTokens: 16_384,
        reasoning: false,
        input: ['text', 'image'],
      });

      const summaryBundle = await scope.summary!.resolve();
      expect(summaryBundle.model).toMatchObject({
        id: 'deepseek-reasoner',
        provider: 'deepseekAcct',
        sdk: 'deepseek',
        promptFamily: 'deepseek',
        contextWindow: 128_000,
        maxTokens: 64_000,
        reasoning: true,
      });

      const perceptionBundle = await scope.perception!.resolve();
      expect(perceptionBundle.model).toMatchObject({
        id: 'gemini-2.5-flash',
        provider: 'googleAcct',
        sdk: 'google',
        promptFamily: 'google',
        contextWindow: 1_048_576,
        maxTokens: 65_536,
        reasoning: true,
        input: ['text', 'image'],
      });

      // Request-time fallback skips codex (401) -> lands on anthropicFallback with its own full descriptor!
      const fallbackReply = await scope.chat.completion.complete(scope.chat.model, { systemPrompt: '', messages: [] });
      expect(fallbackReply.content).toEqual([{ type: 'text', text: 'answered:anthropicAcct' }]);
    } finally {
      await scope.release();
    }

    // 2) Selection-time fallback onto codexFallback preserves Codex's promptCacheRouting & descriptor!
    registry.clear();
    registry.markUnavailable({ accountId: 'compatAcct', model: 'gpt-4o', reason: 'quota_exhausted', until: Date.now() + 60_000 });
    const selectedCodexScope = await runtime.acquireForContext({ lease, snapshots, context });
    try {
      expect(selectedCodexScope.chat.binding.profile.id).toBe('codexFallback');
      expect(selectedCodexScope.chat.model).toMatchObject({
        id: 'gpt-5-codex',
        provider: 'codexAcct',
        sdk: 'openai',
        promptFamily: 'openai',
        promptCacheRouting: 'driver',
        contextWindow: 200_000,
        maxTokens: 100_000,
        reasoning: true,
        executionPolicy: { maxRetries: 0 },
      });
    } finally {
      await selectedCodexScope.release();
    }

    // 3) Direct resolvePurposeExecution verifies each fallback candidate resolves full traits for fallbackTranscriptFit.
    registry.clear();
    registry.markUnavailable({ accountId: 'compatAcct', model: 'gpt-4o', reason: 'quota_exhausted', until: Date.now() + 60_000 });
    registry.markUnavailable({ accountId: 'codexAcct', model: 'gpt-5-codex', reason: 'auth', until: Date.now() + 60_000 });
    const directRuntime = createInferenceRuntime({
      repository: { readGraph: async () => graph },
      drivers: {
        acquire: async ({ service }) => ({ reference: service.driver, definition: drivers[service.driver.id]!, release() {} }),
      },
      credentials: () => ({ bindRequest: ({ request }) => request, authorize: async () => ({ token: 'k', headers: {}, revision: '1' }) }),
      fetch: () => async () => { throw new Error('network disabled'); },
    });
    const opScope = await directRuntime.openScope({ context });
    try {
      const primaryBinding = await opScope.resolve({ kind: 'language', purpose: 'chat' });
      const resolvedBundle = await resolvePurposeExecution({ scope: opScope, purpose: 'chat', primary: primaryBinding, registry });
      expect(resolvedBundle.model).toMatchObject({
        id: 'claude-sonnet-4-5',
        provider: 'anthropicAcct',
        sdk: 'anthropic',
        promptFamily: 'anthropic',
        nativeDeferredTools: true,
        contextWindow: 200_000,
        maxTokens: 2048,
        reasoning: true,
      });
      // Because `promptFamily` and `reasoning` are preserved on the fallback descriptor, Anthropic tool-loop check activates properly.
      const unsignedToolLoopContext: Context = {
        messages: [
          createUserMessage('run tool'),
          {
            role: 'assistant',
            content: [{ type: 'toolCall', id: 'tc1', name: 'lookup', arguments: {} }],
            api: 'provider',
            provider: 'anthropicAcct',
            model: 'claude-sonnet-4-5',
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'toolUse',
            timestamp: 1,
          },
        ],
      };
      expect(fallbackTranscriptFit(resolvedBundle.model, unsignedToolLoopContext)).toBe('no-thinking');
    } finally {
      await opScope.close();
      directRuntime.retire();
      lease.release();
      await runtime.dispose();
    }
  });

  it('ambient-engagement createEngagementJudgeMember preserves describeModel traits and ResolvedModelDescriptor', async () => {
    const base = graphFixture();
    const owner = { rootId: 'root', ownerId: HOST, revision: 1 };
    const graph = normalizeProviderGraph({
      ...base,
      services: {
        service: {
          ...owner,
          id: 'service',
          driver: { id: codexProvider.id, owner: 'root/providers', contractVersion: '1' },
          options: {},
          models: {
            'gpt-5-codex': { id: 'gpt-5-codex', kinds: ['language'], protocol: 'codex-responses', streaming: true },
          },
        },
      },
      accounts: {
        account: { ...owner, id: 'account', serviceId: 'service', incarnation: '1', authentication: { method: 'oauth' } },
      },
      profiles: {
        judge: { ...owner, id: 'judge', accountId: 'account', model: 'gpt-5-codex', parameters: {} },
      },
      purposes: {
        defaults: { chat: 'judge' },
        ambient: { profile: 'judge' },
      },
    });

    const customDriver = defineProvider({
      ...codexProvider,
      createExecution: () => ({
        language: {
          generate: async () => assistant(JSON.stringify({ engage: true, confidence: 0.9, reason: 'relevant' })),
          stream: async () => (async function* () {})(),
        },
      }),
    });

    const runtime = createInferenceRuntime({
      repository: { readGraph: async () => graph },
      drivers: { acquire: async ({ service }) => ({ reference: service.driver, definition: customDriver as ProviderDefinition<unknown, unknown>, release() {} }) },
      credentials: () => ({ bindRequest: ({ request }) => request, authorize: async () => ({ token: 'k', headers: {}, revision: '1' }) }),
      fetch: () => async () => { throw new Error('network disabled'); },
    });

    const scope = await runtime.openScope({ context });
    const describeSpy = vi.fn(scope.describeModel);
    const instrumentedScope = { ...scope, describeModel: describeSpy };
    try {
      const member = createEngagementJudgeMember({ scope: instrumentedScope, profileId: 'judge' })!;
      const judge = await member.create({});
      expect(describeSpy).toHaveBeenCalledTimes(1);

      const internalModel = (judge as unknown as { model: Model }).model;
      expect(internalModel).toMatchObject({
        id: 'gpt-5-codex',
        provider: 'account',
        api: 'provider',
        sdk: 'openai',
        promptFamily: 'openai',
        promptCacheRouting: 'driver',
        contextWindow: 200_000,
        maxTokens: 100_000,
        reasoning: true,
      });

      const judgment = await judge.judge({
        botName: 'Zhin',
        recent: ['Alice (1): anyone knows how to configure cache?'],
        signal: new AbortController().signal,
      });
      expect(judgment.engage).toBe(true);

      // Also supports minimal scope callers without `describeModel` while still deriving binding/catalog metadata.
      const minimalMember = createEngagementJudgeMember({
        scope: { graph: scope.graph, client: scope.client, resolve: scope.resolve },
        profileId: 'judge',
      })!;
      const minimalJudge = await minimalMember.create({});
      expect((minimalJudge as unknown as { model: Model }).model).toMatchObject({
        sdk: 'openai',
        promptCacheRouting: 'driver',
        contextWindow: 200_000,
        maxTokens: 100_000,
      });
      expect((await minimalJudge.judge({
        botName: 'Zhin',
        recent: ['Alice (1): test minimal scope'],
        signal: new AbortController().signal,
      })).engage).toBe(true);
    } finally {
      await scope.close();
      runtime.retire();
    }
  });
});
