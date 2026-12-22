import {
  isSdkId,
  resolveEffectiveOutputTokens,
  type AssistantMessage,
  type Context,
  type LlmCompletionPort,
  type Model,
  type ModelInputModality,
  type SdkId,
  type StreamOptions,
  type ThinkingLevel,
} from '@zhin.js/ai';
import {
  createProfileReference,
  ProviderError,
  type ExecutionBinding,
  type InferenceClient,
  type InferenceOperationScope,
  type LanguagePurpose,
  type ProviderExecutionPolicy,
} from '@zhin.js/ai/provider';
import { inferModelCapabilities } from '@zhin.js/ai/providers';
import type { ModelDescriptorTraits, ModelExecutionBundle, ResolvedModelDescriptor } from './types.js';

const THINKING_LEVELS: ReadonlySet<string> = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

const DRIVER_FAMILY_MAP: Readonly<Record<string, SdkId>> = {
  openai: 'openai',
  'codex-subscription': 'openai',
  anthropic: 'anthropic',
  'claude-subscription': 'anthropic',
  google: 'google',
  antigravity: 'google',
  deepseek: 'deepseek',
  minimax: 'minimax',
  ollama: 'openai-compatible',
  'openai-compatible': 'openai-compatible',
  cloudflare: 'openai-compatible',
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function finiteNumber(value: unknown, min = 0): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min ? value : undefined;
}

function validSdkId(value: unknown): SdkId | undefined {
  return typeof value === 'string' && isSdkId(value) ? value : undefined;
}

function validThinkingLevel(value: unknown): ThinkingLevel | undefined {
  return typeof value === 'string' && THINKING_LEVELS.has(value) ? (value as ThinkingLevel) : undefined;
}

function inferFamilyFromProtocol(protocol: string | undefined): SdkId | undefined {
  switch (protocol) {
    case 'anthropic-messages':
      return 'anthropic';
    case 'google-generate-content':
    case 'antigravity-generate-content':
      return 'google';
    case 'openai-responses':
    case 'codex-responses':
      return 'openai';
    case 'openai-chat':
      return 'openai-compatible';
    default:
      return undefined;
  }
}

function inferFamilyFromBinding(binding: ExecutionBinding, protocol: string | undefined): SdkId | undefined {
  const driverId = binding.service.driver.id;
  if (driverId === 'opencode-go' || driverId === 'opencode-zen') {
    return inferFamilyFromProtocol(protocol);
  }
  return DRIVER_FAMILY_MAP[driverId] ?? inferFamilyFromProtocol(protocol);
}

function deriveExecutionPolicy(
  explicit: ProviderExecutionPolicy | undefined,
  parameters: ExecutionBinding['profile']['parameters'],
): ProviderExecutionPolicy | undefined {
  if (explicit) return explicit;
  const maxRetries = finiteNumber(parameters.maxRetries, 0);
  const requestTimeoutMs = finiteNumber(parameters.requestTimeoutMs, 0);
  if (maxRetries === undefined && requestTimeoutMs === undefined) return undefined;
  return Object.freeze({
    ...(maxRetries !== undefined ? { maxRetries } : {}),
    ...(requestTimeoutMs !== undefined ? { requestTimeoutMs } : {}),
  });
}

function deriveStreamTimeout(
  explicit: Model['streamTimeout'] | undefined,
  parameters: ExecutionBinding['profile']['parameters'],
): Model['streamTimeout'] | undefined {
  if (explicit) return explicit;
  const firstChunkMs = finiteNumber(parameters.firstChunkTimeoutMs, 1);
  const chunkMs = finiteNumber(parameters.chunkTimeoutMs, 1);
  if (firstChunkMs === undefined && chunkMs === undefined) return undefined;
  return Object.freeze({
    ...(firstChunkMs !== undefined ? { firstChunkMs } : {}),
    ...(chunkMs !== undefined ? { chunkMs } : {}),
  });
}

function sameCompat(a: Model['compat'], b: Model['compat']): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  const keysA = Object.keys(recordA).filter(key => recordA[key] !== undefined).sort();
  const keysB = Object.keys(recordB).filter(key => recordB[key] !== undefined).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key, index) => key === keysB[index] && recordA[key] === recordB[key]);
}

/**
 * Resolve the authoritative {@link ResolvedModelDescriptor} from an {@link ExecutionBinding},
 * optional {@link ModelDescriptorTraits}, service options, and built-in model capability metadata.
 */
export function resolveModelDescriptor(
  binding: ExecutionBinding,
  traits: ModelDescriptorTraits = {},
): ResolvedModelDescriptor {
  const modelsMap = binding.service.models;
  const serviceModel = modelsMap && Object.hasOwn(modelsMap, binding.model.id)
    ? modelsMap[binding.model.id]
    : modelsMap && Object.hasOwn(modelsMap, binding.profile.model)
      ? modelsMap[binding.profile.model]
      : undefined;
  const protocol = binding.model.protocol || serviceModel?.protocol || '';
  const kinds = binding.model.kinds?.length ? binding.model.kinds : (serviceModel?.kinds ?? ['language']);
  const catalog = inferModelCapabilities({ modelId: binding.model.id, protocol, kinds });
  const serviceOptions = isPlainRecord(binding.service.options) ? binding.service.options : undefined;
  const serviceCompat = isPlainRecord(serviceOptions?.compat) ? (serviceOptions.compat as Model['compat']) : undefined;
  const traitsCompat = isPlainRecord(traits.compat) ? traits.compat : undefined;
  const compat = serviceCompat || traitsCompat
    ? Object.freeze({ ...serviceCompat, ...traitsCompat }) as NonNullable<Model['compat']>
    : undefined;
  const baseUrl = nonEmptyString(traits.baseUrl) ?? nonEmptyString(serviceOptions?.baseUrl);
  const inferredFamily = inferFamilyFromBinding(binding, protocol);
  const promptFamily = nonEmptyString(traits.promptFamily)
    ?? (traits.sdk === 'ollama' ? 'openai-compatible' : validSdkId(traits.sdk))
    ?? inferredFamily;
  const sdk = validSdkId(traits.sdk) ?? validSdkId(promptFamily) ?? inferredFamily;
  const midConversationSystem = traits.midConversationSystem ?? compat?.midConversationSystem;
  const promptCacheRouting = traits.promptCacheRouting
    ?? (binding.service.driver.id === 'codex-subscription' || protocol === 'codex-responses' ? 'driver' : undefined);
  const unsupportedRequestOptions = traits.unsupportedRequestOptions?.length
    ? Object.freeze([...traits.unsupportedRequestOptions])
    : undefined;
  const toolCalling = binding.model.toolCalling ?? serviceModel?.toolCalling ?? catalog.toolCalling;
  const nativeDeferredTools = traits.nativeDeferredTools !== undefined
    ? traits.nativeDeferredTools
    : (binding.service.driver.id === 'anthropic' || binding.service.driver.id === 'claude-subscription') && toolCalling === true
      ? true
      : undefined;
  const executionPolicy = deriveExecutionPolicy(traits.executionPolicy, binding.profile.parameters);
  const streamTimeout = deriveStreamTimeout(traits.streamTimeout, binding.profile.parameters);
  const thinkingLevel = validThinkingLevel(traits.thinkingLevel ?? binding.profile.parameters.thinkingLevel);
  const contextWindow = finiteNumber(traits.contextWindow, 0)
    ?? finiteNumber(binding.model.contextWindow, 0)
    ?? finiteNumber(serviceModel?.contextWindow, 0)
    ?? finiteNumber(catalog.contextWindow, 1)
    ?? 0;
  const maxTokens = finiteNumber(traits.maxTokens, 0)
    ?? resolveEffectiveOutputTokens({
      configured: finiteNumber(binding.profile.parameters.maxOutputTokens, 0),
      declared: finiteNumber(binding.model.maxOutputTokens, 0)
        ?? finiteNumber(serviceModel?.maxOutputTokens, 0)
        ?? finiteNumber(catalog.maxOutputTokens, 1),
    });
  const reasoning = typeof traits.reasoning === 'boolean'
    ? traits.reasoning
    : typeof binding.model.thinking === 'boolean'
      ? binding.model.thinking
      : typeof serviceModel?.thinking === 'boolean'
        ? serviceModel.thinking
        : catalog.thinking;
  const input: ModelInputModality[] = [...(traits.input ?? binding.model.input ?? serviceModel?.input ?? catalog.input)];

  return Object.freeze({
    id: binding.model.id,
    name: binding.profile.label ?? binding.profile.id,
    provider: binding.account.id,
    api: 'provider',
    ...(sdk ? { sdk } : {}),
    ...(promptFamily ? { promptFamily } : {}),
    ...(nativeDeferredTools !== undefined ? { nativeDeferredTools } : {}),
    ...(traits.toolChoiceNone === true ? { toolChoiceNone: true } : {}),
    ...(promptCacheRouting ? { promptCacheRouting } : {}),
    ...(unsupportedRequestOptions ? { unsupportedRequestOptions } : {}),
    ...(midConversationSystem ? { midConversationSystem } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(compat ? { compat } : {}),
    ...(executionPolicy ? { executionPolicy } : {}),
    ...(traits.toolCallReasoning ? { toolCallReasoning: traits.toolCallReasoning } : {}),
    ...(streamTimeout ? { streamTimeout } : {}),
    ...(traits.providerOptions ? { providerOptions: traits.providerOptions } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    input,
    contextWindow,
    maxTokens,
    reasoning,
  });
}

/** Metadata for the already selected model. It never resolves an alias or creates an SDK. */
export function invocationModel(
  binding: ExecutionBinding,
  traits: ModelDescriptorTraits = {},
): ResolvedModelDescriptor {
  return resolveModelDescriptor(binding, traits);
}

export interface InvocationCompletionOptions {
  readonly binding: ExecutionBinding;
  readonly client: InferenceClient;
  readonly purpose: LanguagePurpose | `agent:${string}`;
  readonly traits?: ModelDescriptorTraits;
  readonly model?: Model;
}

/** agentLoop's completion port over one fixed inference binding, with no model directory. */
export function createInvocationCompletion(input: InvocationCompletionOptions): LlmCompletionPort {
  const selected: Model = input.model
    ? (input.traits
        ? Object.freeze({ ...resolveModelDescriptor(input.binding, input.traits), ...input.model })
        : Object.freeze({ ...input.model }))
    : resolveModelDescriptor(input.binding, input.traits);
  const strictDescriptor = input.model !== undefined || input.traits !== undefined;
  const profile = createProfileReference({ binding: input.binding, kind: 'language' });
  const complete = async (model: Model, context: Context, options: StreamOptions = {}): Promise<AssistantMessage> => {
    if (
      model.provider !== selected.provider
      || model.id !== selected.id
      || model.api !== selected.api
      || model.contextWindow !== selected.contextWindow
      || model.maxTokens !== selected.maxTokens
      || Boolean(model.reasoning) !== Boolean(selected.reasoning)
      || JSON.stringify(model.input) !== JSON.stringify(selected.input)
      || (strictDescriptor && (
        model.sdk !== selected.sdk
        || model.promptFamily !== selected.promptFamily
        || model.promptCacheRouting !== selected.promptCacheRouting
        || !sameCompat(model.compat, selected.compat)
      ))
    ) {
      throw new ProviderError('stale-reference');
    }
    const { signal, ...requestOptions } = options;
    const request = { context, options: requestOptions };
    if (!options.onTextDelta || input.binding.model.streaming !== true) {
      return input.client.generate({ profile, purpose: input.purpose, request, signal });
    }
    const run = await input.client.stream({ profile, purpose: input.purpose, request, signal });
    let result: AssistantMessage | undefined;
    let started = false;
    try {
      for await (const event of run) {
        // A transport that cannot report headers still proves a response with its first event.
        if (!started) { started = true; options.onResponseStart?.(); }
        if (event.type === 'text_delta' && event.text) options.onTextDelta(event.text);
        if (event.type === 'error') throw event.error ?? new Error('Inference stream failed');
        if (event.type === 'done' && event.message) result = event.message;
      }
      if (!result) throw new Error('Inference stream ended without a terminal result');
      return result;
    } finally { await run.close(); }
  };
  return Object.freeze({ complete, completeSimple: complete });
}

/** Resolve traits once from the scope and construct a matching descriptor + completion bundle. */
export async function createExecutionBundle(input: Readonly<{
  scope: Pick<InferenceOperationScope, 'client'> & Partial<Pick<InferenceOperationScope, 'describeModel'>>;
  binding: ExecutionBinding;
  purpose: LanguagePurpose | `agent:${string}`;
}>): Promise<ModelExecutionBundle> {
  const traits = input.scope.describeModel
    ? await input.scope.describeModel({
        purpose: input.purpose,
        profile: createProfileReference({ binding: input.binding, kind: 'language' }),
      })
    : undefined;
  const model = resolveModelDescriptor(input.binding, traits);
  return Object.freeze({
    binding: input.binding,
    model,
    completion: createInvocationCompletion({
      binding: input.binding,
      client: input.scope.client,
      purpose: input.purpose,
      traits,
      model,
    }),
  });
}
