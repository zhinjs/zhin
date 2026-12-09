import type { Context } from '../types/context.js';
import type { Model, OpenAiCompatFlags } from '../types/model.js';
import type { StreamOptions } from '../llm-api-runtime.js';
import type { SdkFamily } from '../../providers/sdk-family.js';

export type NativeProtocol = 'openai-chat' | 'openai-responses' | 'anthropic' | 'google';

export interface NativeLlmEndpointConfig {
  readonly family: SdkFamily;
  readonly api?: string;
  readonly modelId: string;
  readonly baseUrl: string;
  readonly token?: string;
  readonly bearer?: boolean;
  readonly compat?: OpenAiCompatFlags;
  readonly fetch: typeof globalThis.fetch;
  readonly providerOptions?: Record<string, Record<string, unknown>>;
}

export interface NativeLlmCallInput {
  readonly endpoint: NativeLlmEndpointConfig;
  readonly model: Model;
  readonly context: Context;
  readonly options?: StreamOptions;
}

/** HTTP error shaped identically to AI_APICallError so `classifyProviderError` handles it uniformly. */
export class NativeLlmHttpError extends Error {
  readonly statusCode: number;
  readonly responseBody: string;
  readonly responseHeaders: Record<string, string>;
  readonly isRetryable: boolean;

  constructor(status: number, bodyText: string, headers: Headers) {
    const summary = bodyText.trim().slice(0, 400);
    super(`HTTP ${status}${summary ? `: ${summary}` : ''}`);
    this.name = 'AI_APICallError';
    this.statusCode = status;
    this.responseBody = bodyText;
    this.responseHeaders = Object.fromEntries(headers.entries());
    this.isRetryable = status === 408 || status === 409 || status === 429 || status >= 500;
  }
}

export function resolveNativeProtocol(family: SdkFamily, api?: string): NativeProtocol {
  if (family === 'anthropic' || family === 'minimax') return 'anthropic';
  if (family === 'google') return 'google';
  if (family === 'openai' && api === 'responses') return 'openai-responses';
  return 'openai-chat';
}
