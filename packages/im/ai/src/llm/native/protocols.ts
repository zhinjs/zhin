import type { Context } from '../types/context.js';
import type { Model } from '../types/model.js';
import type { StreamOptions } from '../llm-api-runtime.js';
import { getProtocolDriver } from '../protocols/registry.js';
import type { EncodedNativeRequest, NativeLlmEndpointConfig, NativeProtocol } from '../protocols/types.js';

export type { EncodedNativeRequest, NativeObservationTool } from '../protocols/types.js';
export { NATIVE_TOOL_CALL_REASONING_PLACEHOLDER, shouldEnsureNativeToolCallReasoning, zodLikeToJsonSchema } from '../protocols/shared.js';
export { sanitizeSchemaForGemini } from '../protocols/google-gemini/index.js';

/** Backward-compatible facade over the pluggable 4-protocol driver registry. */
export function encodeNativeRequest(
  protocol: NativeProtocol,
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  return getProtocolDriver(protocol).encodeRequest({
    endpoint,
    model,
    context,
    options,
    stream,
  });
}
