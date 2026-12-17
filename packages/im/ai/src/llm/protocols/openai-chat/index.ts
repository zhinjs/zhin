import type { LlmProtocolDriver } from "../types.js";
import { createOpenAiChatDecoderSession, decodeOpenAiChatNonStreamingFrames } from "./decode.js";
import { encodeOpenAiChatRequest } from "./encode.js";

export const openAiChatDriver: LlmProtocolDriver = {
  protocol: "openai-chat",
  capabilities: {
    nativeDeferredTools: false,
    explicitPromptCache: false,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeOpenAiChatRequest,
  createDecoderSession: createOpenAiChatDecoderSession,
  decodeNonStreamingFrames: decodeOpenAiChatNonStreamingFrames,
};
