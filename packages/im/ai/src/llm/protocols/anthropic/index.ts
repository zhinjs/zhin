import type { LlmProtocolDriver } from "../types.js";
import { createAnthropicDecoderSession, decodeAnthropicNonStreamingFrames } from "./decode.js";
import { encodeAnthropicRequest, ZHIN_STRUCTURED_OUTPUT_TOOL } from "./encode.js";

export { ZHIN_STRUCTURED_OUTPUT_TOOL };

export const anthropicDriver: LlmProtocolDriver = {
  protocol: "anthropic",
  capabilities: {
    nativeDeferredTools: true,
    explicitPromptCache: true,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeAnthropicRequest,
  createDecoderSession: createAnthropicDecoderSession,
  decodeNonStreamingFrames: decodeAnthropicNonStreamingFrames,
};
