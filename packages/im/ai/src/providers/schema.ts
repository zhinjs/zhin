import { resolveEffectiveOutputTokens } from '../llm/llm-api-runtime.js';
import { ls, LiteSchemaError, type LiteSchema } from './lite-schema.js';
import type { ProviderSchema } from '../provider/driver.js';
import type { OpenAiCompatFlags } from '../llm/types/model.js';
import type { ImageGenerationDefaults } from '../image-generation.js';
import type { GeminiContextCacheConfig } from '../llm/gemini-context-cache.js';
import type { SdkFamily } from './sdk-family.js';
import type { ModelDefinition } from '../provider/types.js';
import type { HarnessProfileSetting } from './model-benchmark-catalog.js';

// Same persisted-address contract as the personal model network boundary.
const authenticationParameters = new Set([
  'key', 'apikey', 'xapikey', 'apisecret', 'apitoken', 'accesskey', 'secretkey', 'secretaccesskey',
  'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authtoken', 'auth', 'authorization',
  'password', 'passwd', 'secret', 'clientsecret', 'credential', 'credentials', 'privatekey',
  'signature', 'sig', 'oauthtoken', 'oauthtokensecret', 'xamzcredential', 'xamzsignature',
  'xgoogcredential', 'xgoogsignature',
]);
function authenticationField(name: string): boolean {
  return authenticationParameters.has(name.replace(/[-_]/gu, '').toLowerCase())
    // Vendor prefixes do not turn an authentication field into public metadata.
    || /(?:^|[-_])(?:api[-_]?key|auth[-_]?token|access[-_]?token|refresh[-_]?token|client[-_]?secret|authorization|password|secret|credentials?|signature|cookie)$/iu.test(name);
}

export function object(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid provider configuration');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Unknown provider configuration field');
  return value;
}

export function optionalString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid provider configuration value');
  return value.trim();
}

export function endpoint(value: unknown, fallback?: string): string {
  const address = optionalString(value) ?? fallback;
  if (!address) throw new Error('A provider endpoint is required');
  const parsed = new URL(address);
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) {
    throw new Error('Invalid provider endpoint');
  }
  for (const key of parsed.searchParams.keys()) {
    if (authenticationField(key)) throw new Error('Credentials belong in the account');
  }
  return parsed.href.replace(/\/$/, '');
}

/** One declaration generates both runtime parsing and the Console's input description. */
export function providerSchema<Out>(shape: LiteSchema<Out>): ProviderSchema<Out> {
  const inputSchema = Object.freeze({ $schema: 'http://json-schema.org/draft-07/schema#', ...shape.toJsonSchema() });
  return { inputSchema, parse(input) {
    try { return shape.parse(input === undefined ? {} : input); }
    catch (error) {
      if (error instanceof LiteSchemaError) throw new Error('Invalid Provider configuration');
      throw error;
    }
  } };
}

const protocolShape = ls.strictObject({
  supportsDeveloperRole: ls.boolean().optional(), includeUsage: ls.boolean().optional(), appendV1: ls.boolean().optional(),
  structuredOutput: ls.enum(['native', 'prompt']).optional(), promptCacheKey: ls.boolean().optional(),
  midConversationSystem: ls.enum(['system', 'developer', 'none']).optional(),
});
const cacheShape = ls.strictObject({ mode: ls.enum(['implicit', 'explicit']).optional(),
  ttlSeconds: ls.number().nonnegative().optional(), minPrefixChars: ls.number().nonnegative().optional() });
const headersShape = ls.record(ls.string()).transform(headers => {
  for (const name of Object.keys(headers)) {
    if (authenticationField(name)) throw new Error('Authentication headers belong in the account');
  }
  return headers;
});
export const serviceFields = {
  headers: headersShape.optional(), authScheme: ls.string().regex(/^[^\r\n]*$/).transform(value => value.trim()).optional(),
};
const compatibilityShapes = {
  openai: protocolShape.pick({ supportsDeveloperRole: true, appendV1: true, structuredOutput: true, midConversationSystem: true }),
  'openai-compatible': protocolShape.pick({ appendV1: true, includeUsage: true, structuredOutput: true, promptCacheKey: true, midConversationSystem: true }),
  anthropic: protocolShape.pick({ structuredOutput: true, midConversationSystem: true }),
  google: protocolShape.pick({ structuredOutput: true, midConversationSystem: true }),
  deepseek: protocolShape.pick({ structuredOutput: true, midConversationSystem: true }),
  minimax: protocolShape.pick({ structuredOutput: true, midConversationSystem: true }),
};
export function compatibleServiceFields() {
  return { ...serviceFields, compat: compatibilityShapes['openai-compatible'].optional() };
}

export interface StandardServiceOptions {
  readonly baseUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly authScheme?: string;
  readonly compat?: OpenAiCompatFlags;
  readonly contextCache?: GeminiContextCacheConfig;
}
export interface FixedServiceOptions { readonly baseUrl: string }

export function serviceSchema(baseUrl?: string, family: SdkFamily = 'openai-compatible') {
  const address = baseUrl ? ls.string().default(baseUrl) : ls.string();
  return providerSchema(ls.strictObject({ baseUrl: address.transform(value => endpoint(value)), ...serviceFields,
    compat: compatibilityShapes[family].optional() }));
}
export function googleServiceSchema(baseUrl: string) {
  return providerSchema(ls.strictObject({ baseUrl: ls.string().default(baseUrl).transform(value => endpoint(value)), ...serviceFields,
    compat: compatibilityShapes.google.optional(),
    contextCache: cacheShape.optional() }));
}
export function fixedServiceSchema(baseUrl: string): ProviderSchema<FixedServiceOptions> {
  return providerSchema(ls.strictObject({ baseUrl: ls.literal(baseUrl).default(baseUrl) }));
}

/** Codex CLI release whose `client_version` the ChatGPT Codex backend is known to answer with a model catalogue
 * (observed in a working Codex CLI model cache). The backend filters `GET /models` by client version, so this is
 * the Codex CLI version reported, not the `@zhin.js/ai` package version. Override per Service with `codexClientVersion`. */
export const CODEX_DEFAULT_CLIENT_VERSION = '0.167.0';
export interface CodexServiceOptions extends FixedServiceOptions {
  /** Codex CLI version sent as `client_version` to model discovery; defaults to {@link CODEX_DEFAULT_CLIENT_VERSION}. */
  readonly codexClientVersion?: string;
}
export function codexServiceSchema(baseUrl: string): ProviderSchema<CodexServiceOptions> {
  return providerSchema(ls.strictObject({ baseUrl: ls.literal(baseUrl).default(baseUrl),
    codexClientVersion: ls.string().trim().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,64})?$/u).optional()
      .describe('Codex CLI version reported to model discovery (default 0.167.0)') }));
}
/** Google Cloud project ID (string form, e.g. `my-project-123`; optionally `domain:project`), never the numeric project number. */
const googleCloudProjectId = /^(?:[a-z][a-z0-9.-]{0,62}:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;
export interface AntigravityServiceOptions extends FixedServiceOptions {
  /** User-chosen Google Cloud project for Code Assist accounts that have a tier but no managed project
   * (gemini-cli `GOOGLE_CLOUD_PROJECT`). Sent as `cloudaicompanionProject` during preparation. */
  readonly projectId?: string;
}
export function antigravityServiceSchema(baseUrl: string): ProviderSchema<AntigravityServiceOptions> {
  return providerSchema(ls.strictObject({ baseUrl: ls.literal(baseUrl).default(baseUrl),
    projectId: ls.string().trim().regex(googleCloudProjectId).optional()
      .describe('Google Cloud project ID (e.g. my-project-123, not the numeric project number); only needed when preparation reports project-required') }));
}

const budget = ls.number().int().nonnegative().max(2_147_483_647);
const imageGenerationShape = ls.strictObject({
  watermarkEnabled: ls.boolean().optional(), defaultSize: ls.string().optional(),
  numSteps: ls.number().int().positive().optional(), quality: ls.string().optional(),
  aspectRatio: ls.string().optional(), imageSize: ls.string().optional(), promptSuffix: ls.string().optional(),
  background: ls.enum(['auto', 'transparent', 'opaque']).optional(),
});
export const modelParameterShape = ls.strictObject({
  temperature: ls.number().optional(), maxOutputTokens: ls.number().int().positive().optional(),
  thinkingLevel: ls.enum(['off', 'low', 'medium', 'high']).optional(),
  harnessProfile: ls.enum(['auto', 'minimal', 'standard', 'guided']).optional()
    .describe('Prompt & tool-guidance weight: auto (benchmark-recommended), minimal (frontier models), standard (balanced), or guided (extra tool/grounding rules for weaker models). Security rules are never downgraded.'),
  requestTimeoutMs: budget.optional(), maxRetries: ls.number().int().nonnegative().optional(),
  firstChunkTimeoutMs: budget.optional(), chunkTimeoutMs: budget.optional(),
  safetySettings: ls.array(ls.strictObject({ category: ls.string(), threshold: ls.string() })).optional(),
  imageGeneration: imageGenerationShape.optional(),
});
export interface StandardModelParameters {
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly thinkingLevel?: 'off' | 'low' | 'medium' | 'high';
  readonly harnessProfile?: HarnessProfileSetting;
  readonly requestTimeoutMs?: number;
  readonly maxRetries?: number;
  readonly firstChunkTimeoutMs?: number;
  readonly chunkTimeoutMs?: number;
  readonly safetySettings?: readonly Readonly<{ category: string; threshold: string }>[];
  readonly imageGeneration?: Omit<ImageGenerationDefaults, 'defaultModel'> & Readonly<{ background?: 'auto' | 'transparent' | 'opaque' }>;
}
/** One model-aware declaration serves persistence, execution and the Console form. */
interface SdkProfileInput {
  family: SdkFamily; model: ModelDefinition; codex?: boolean; restImage?: 'minimax' | 'cloudflare';
}
export function sdkProfileSchema(input: Readonly<SdkProfileInput & { codex: true }>): ProviderSchema<Omit<StandardModelParameters, 'temperature' | 'maxOutputTokens' | 'imageGeneration' | 'safetySettings'>>;
export function sdkProfileSchema(input: Readonly<SdkProfileInput>): ProviderSchema<StandardModelParameters>;
export function sdkProfileSchema(input: Readonly<SdkProfileInput>): ProviderSchema<StandardModelParameters> {
  const { model, family } = input;
  if (model.kinds.length !== 1) throw new Error('A Profile requires one model protocol kind');
  if (model.kinds[0] === 'language') {
    const base = input.codex ? modelParameterShape.omit({ temperature: true, maxOutputTokens: true, imageGeneration: true, safetySettings: true })
      : family === 'google' ? modelParameterShape.omit({ imageGeneration: true }) : modelParameterShape.omit({ imageGeneration: true, safetySettings: true });
    const described = input.codex ? base : base.extend({ maxOutputTokens: modelParameterShape.shape.maxOutputTokens.describe(
      `Optional output budget. When omitted, the current declared model maximum or the existing framework budget is used (${resolveEffectiveOutputTokens({ declared: model.maxOutputTokens })}). Explicit request options take precedence.`) });
    return providerSchema(described.extend({ thinkingLevel: model.thinking === true ? modelParameterShape.shape.thinkingLevel : ls.literal('off').optional() }));
  }
  if (model.kinds[0] !== 'image') throw new Error('Unsupported model kind');
  const image = imageGenerationShape;
  const imageParameters = input.restImage === 'cloudflare' ? image.pick({ promptSuffix: true, numSteps: true })
    : input.restImage === 'minimax' ? image.pick({ promptSuffix: true, aspectRatio: true, ...(model.id === 'image-01' ? { defaultSize: true } : {}) })
      : family === 'google' ? image.pick({ promptSuffix: true, aspectRatio: true, imageSize: true })
        : family === 'openai-compatible' ? image.pick({ promptSuffix: true, defaultSize: true, quality: true, background: true, watermarkEnabled: true })
          : family === 'openai' ? image.pick({ promptSuffix: true, defaultSize: true, quality: true, background: true }) : undefined;
  if (!imageParameters) throw new Error('Unsupported image protocol');
  return providerSchema(ls.strictObject({ requestTimeoutMs: modelParameterShape.shape.requestTimeoutMs,
    firstChunkTimeoutMs: modelParameterShape.shape.firstChunkTimeoutMs,
    maxRetries: input.restImage ? ls.literal(0).optional() : modelParameterShape.shape.maxRetries,
    imageGeneration: imageParameters.optional() }));
}
