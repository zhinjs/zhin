import type { LlmProtocolDriver } from "../types.js";
import { createOpenAiResponsesDecoderSession, decodeOpenAiResponsesNonStreamingFrames } from "./decode.js";
import { encodeOpenAiResponsesRequest } from "./encode.js";

export const openAiResponsesDriver: LlmProtocolDriver = {
  protocol: "openai-responses",
  capabilities: {
    nativeDeferredTools: false,
    explicitPromptCache: false,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeOpenAiResponsesRequest,
  createDecoderSession: createOpenAiResponsesDecoderSession,
  decodeNonStreamingFrames: decodeOpenAiResponsesNonStreamingFrames,
};
