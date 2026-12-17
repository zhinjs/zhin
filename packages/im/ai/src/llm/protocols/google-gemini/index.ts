import type { LlmProtocolDriver } from "../types.js";
import { createGoogleDecoderSession, decodeGoogleNonStreamingFrames } from "./decode.js";
import { encodeGoogleRequest } from "./encode.js";
import { sanitizeSchemaForGemini } from "./schema.js";

export { sanitizeSchemaForGemini };

export const googleGeminiDriver: LlmProtocolDriver = {
  protocol: "google",
  capabilities: {
    nativeDeferredTools: false,
    explicitPromptCache: false,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeGoogleRequest,
  createDecoderSession: createGoogleDecoderSession,
  decodeNonStreamingFrames: decodeGoogleNonStreamingFrames,
};
