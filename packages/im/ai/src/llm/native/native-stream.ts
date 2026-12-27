/**
 * Zero-dependency production native streaming and non-streaming LLM executor backed by
 * the pluggable 4-protocol driver registry and unified `ProtocolDecoderSession`.
 */
import { formatCompact, getLogger } from '@zhin.js/logger';
import { ProviderProtocolError } from '../../providers/errors.js';
import type { AssistantStreamEvent, LlmRequestObservation, StreamOptions } from '../llm-api-runtime.js';
import { projectProviderDiagnostics } from '../provider-diagnostics.js';
import { classifyProviderError, markChargedEarlier, providerFailureMayCost } from '../provider-resilience.js';
import { getProtocolDriver, resolveNativeProtocol } from '../protocols/registry.js';
import {
  NormalizedProviderError,
  type EncodedNativeRequest,
  type NativeLlmCallInput,
  type ProtocolDecoderResult,
  type ProtocolDecoderSession,
  type WireHookRequestContext,
} from '../protocols/types.js';
import type { AssistantMessage } from '../types/agent-message.js';
import { parseSseStream, type SseEvent } from './sse.js';

const logger = getLogger('LLM');

function snapshotValue(value: unknown): unknown {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return { type: 'binary', omitted: true };
  if (value instanceof URL) return value.protocol === 'data:' ? { type: 'binary', omitted: true } : value.href;
  if (typeof value === 'string') return value.startsWith('data:') ? '[media omitted]' : value;
  if (Array.isArray(value)) return value.map(snapshotValue);
  if (!value || typeof value !== 'object') return value;
  const item = value as Record<string, unknown>;
  if (item.type === 'file' || item.type === 'image' || item.type === 'document' || item.type === 'reasoning-file' || item.type === 'image_url' || item.type === 'input_image') {
    const source = item.source && typeof item.source === 'object' ? item.source as Record<string, unknown> : undefined;
    const mediaType = typeof item.mediaType === 'string'
      ? item.mediaType
      : (typeof source?.media_type === 'string' ? source.media_type : undefined);
    return { type: item.type, ...(mediaType ? { mediaType } : {}), omitted: true };
  }
  if (item.inlineData && typeof item.inlineData === 'object') {
    const mime = (item.inlineData as Record<string, unknown>).mimeType;
    return { type: 'image', ...(typeof mime === 'string' ? { mediaType: mime } : {}), omitted: true };
  }
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, snapshotValue(v)]));
}

function observeNativeRequest(
  observer: StreamOptions['onRequest'],
  obs: EncodedNativeRequest['observation'],
): void {
  if (!observer) return;
  let observation: LlmRequestObservation;
  try {
    observation = {
      status: 'captured',
      input: {
        ...(obs.system === undefined ? {} : { system: snapshotValue(projectProviderDiagnostics(obs.system)) }),
        messages: obs.messages.map((message) => snapshotValue(projectProviderDiagnostics(message))),
        tools: obs.tools.map((tool) => ({
          name: String(tool.name),
          ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
          inputSchema: snapshotValue(tool.inputSchema),
        })),
        ...(obs.outputSchema === undefined ? {} : { output_schema: snapshotValue(obs.outputSchema) }),
      },
    };
  } catch {
    observation = { status: 'capture_failed' };
  }
  try {
    void Promise.resolve(observer(observation)).catch(() => undefined);
  } catch {
    // Observer failures are diagnostic only.
  }
}

async function* withChunkTimeout(
  source: AsyncGenerator<SseEvent>,
  chunkMs: number | undefined,
  onTimeout?: (error: Error) => void,
  firstChunkMs?: number | undefined,
): AsyncGenerator<SseEvent> {
  if ((!chunkMs || chunkMs <= 0) && (!firstChunkMs || firstChunkMs <= 0)) {
    yield* source;
    return;
  }
  let receivedFirst = false;
  try {
    while (true) {
      const activeTimeoutMs = !receivedFirst && firstChunkMs && firstChunkMs > 0 ? firstChunkMs : chunkMs;
      if (!activeTimeoutMs || activeTimeoutMs <= 0) {
        const next = await source.next();
        if (next.done) break;
        receivedFirst = true;
        yield next.value;
        continue;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const next = await Promise.race([
          source.next(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              const timeoutErr = Object.assign(new Error(`LLM stream chunk timed out after ${activeTimeoutMs}ms`), { name: 'TimeoutError' });
              onTimeout?.(timeoutErr);
              reject(timeoutErr);
            }, activeTimeoutMs);
          }),
        ]);
        if (next.done) break;
        receivedFirst = true;
        yield next.value;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  } finally {
    // Do not await `source.return`: if `source.next()` timed out on a stalled stream,
    // awaiting `return()` would block behind the hung `reader.read()`.
    void source.return?.(undefined).catch(() => undefined);
  }
}

async function waitRetryDelay(
  headers: Headers,
  attempt: number,
  signal?: AbortSignal,
  retryAfterMs?: number,
): Promise<void> {
  const retryAfterSec = Number(headers.get('retry-after'));
  const headerMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
    ? retryAfterSec * 1000
    : undefined;
  const hintMs = retryAfterMs !== undefined && retryAfterMs > 0 ? retryAfterMs : headerMs;
  const waitMs = hintMs !== undefined
    ? Math.min(hintMs, 10_000)
    : Math.min(500 * (2 ** (attempt - 1)), 4_000);
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, waitMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function prepareWireCall(input: NativeLlmCallInput, stream: boolean) {
  const protocol = resolveNativeProtocol(input.endpoint.family, input.endpoint.api);
  const driver = getProtocolDriver(protocol);
  const encoded = driver.encodeRequest({
    endpoint: input.endpoint,
    model: input.model,
    context: input.context,
    options: input.options,
    stream,
  });
  const wireCtx: WireHookRequestContext = {
    url: encoded.url,
    headers: { ...encoded.headers },
    body: encoded.body,
    protocol,
    endpoint: input.endpoint,
    model: input.model,
    stream,
    sessionId: input.endpoint.sessionId ?? input.options?.sessionId,
    ...(input.endpoint.grant ? { grant: input.endpoint.grant } : {}),
  };
  if (input.endpoint.wireHook?.transformRequest) {
    await input.endpoint.wireHook.transformRequest(wireCtx);
  }
  input.options?.onPayload?.(wireCtx.body);
  return { protocol, driver, encoded, wireCtx };
}

const SAFE_ERROR_TOKEN_RE = /^[A-Za-z0-9_.-]{1,64}$/u;
const SAFE_ERROR_FIELD_RE = /\b(?:messages|tools|system|thinking|output_config|tool_choice|max_tokens|temperature|top_p|model|input|contents|generationConfig)(?:(?:\.\d+|\[\d+\]|\.[a-z_][a-z0-9_]*){0,8})\b/u;

const SAFE_ERROR_REASON_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/invalid\b[^.\n]{0,40}\bsignature|\bsignature\b[^.\n]{0,40}\binvalid|\bsignature\b[^.\n]{0,40}\bthinking/iu, 'invalid_thinking_signature'],
  [/expected\b[^.\n]{0,40}\b(?:thinking|redacted_thinking)|\bredacted_thinking\b[^.\n]{0,40}\bfound/iu, 'thinking_block_required'],
  [/thinking\b[^.\n]{0,40}\bcannot be modified|modified\b[^.\n]{0,40}\bthinking/iu, 'thinking_block_modified'],
  [/\btool_search\b|\bdefer_loading\b/iu, 'tool_search_or_deferred_invalid'],
  [/\bcache_control\b/iu, 'cache_control_invalid'],
  [/\btool_use_id\b|tool_result[^.\n]{0,40}tool_use/iu, 'tool_use_id_mismatch'],
  [/text content blocks must be non-empty|content[^.\n]{0,30}(?:must be non-empty|cannot be empty)/iu, 'empty_content_block'],
  [/\binput_schema\b|invalid[^.\n]{0,30}\btool/iu, 'invalid_tool_schema'],
  [/extra inputs are not permitted|unknown parameter|unrecognized|not supported/iu, 'unsupported_parameter'],
  [/field required|missing required/iu, 'field_required'],
  [/prompt is too long|maximum context length|context_length_exceeded|too many tokens/iu, 'context_length_exceeded'],
];

function safeErrorToken(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && SAFE_ERROR_TOKEN_RE.test(value)) return value;
  return undefined;
}

/**
 * Extracts only a whitelisted API schema path (e.g. `messages.5.content.0.thinking.signature`)
 * and fixed diagnostic enum from a 4xx provider error message, never echoing raw upstream text.
 */
function extractSafeBadRequestDetails(error: unknown): { errorField?: string; errorReason?: string } {
  if (!(error instanceof NormalizedProviderError) || !error.message) return {};
  if (!error.statusCode || error.statusCode < 400 || error.statusCode >= 500) return {};
  const fieldMatch = SAFE_ERROR_FIELD_RE.exec(error.message);
  const errorField = fieldMatch?.[0];
  let errorReason: string | undefined;
  for (const [pattern, label] of SAFE_ERROR_REASON_PATTERNS) {
    if (pattern.test(error.message)) {
      errorReason = label;
      break;
    }
  }
  return { ...(errorField ? { errorField } : {}), ...(errorReason ? { errorReason } : {}) };
}

function logNativeError(input: NativeLlmCallInput, error: unknown): void {
  const facts = classifyProviderError(error);
  const errorType = error instanceof NormalizedProviderError ? safeErrorToken(error.type) : undefined;
  const errorCode = error instanceof NormalizedProviderError ? safeErrorToken(error.code) : undefined;
  const { errorField, errorReason } = extractSafeBadRequestDetails(error);
  logger.warn(formatCompact({
    op: 'native_llm_stream_error',
    provider: input.model.provider,
    model: input.model.id,
    kind: facts.kind,
    ...(facts.status ? { status: facts.status } : {}),
    ...(errorType ? { error_type: errorType } : {}),
    ...(errorCode ? { error_code: errorCode } : {}),
    ...(errorField ? { error_field: errorField } : {}),
    ...(errorReason ? { error_reason: errorReason } : {}),
  }));
}

async function* consumeSseIntoSession(
  sseStream: AsyncGenerator<SseEvent>,
  session: ProtocolDecoderSession,
  unwrapPayload?: (raw: unknown) => unknown,
): AsyncGenerator<AssistantStreamEvent> {
  for await (const sse of sseStream) {
    const data = sse.data.trim();
    if (!data || data === '[DONE]') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      continue;
    }
    const frame = unwrapPayload ? unwrapPayload(parsed) : parsed;
    if (frame == null) continue;
    for (const event of session.pushFrame(frame, sse.event)) {
      yield event;
    }
  }
}

/** Streams a language request directly via native `fetch` + SSE without loading Vercel AI SDK. */
export async function* streamViaNativeLlm(input: NativeLlmCallInput): AsyncGenerator<AssistantStreamEvent> {
  const maxRetries = input.options?.maxRetries ?? 0;
  const signal = input.options?.signal;
  let attempt = 0;
  let chargedEarlier = false;
  let prepared: Awaited<ReturnType<typeof prepareWireCall>>;
  let response: Response;
  let timeoutController: AbortController;
  let attemptSignal: AbortSignal;
  let nonStreamingFrames: readonly unknown[] | undefined;
  const unwrapPayload = input.endpoint.wireHook?.unwrapPayload;
  while (true) {
    try {
      timeoutController = new AbortController();
      attemptSignal = AbortSignal.any(signal ? [signal, timeoutController.signal] : [timeoutController.signal]);
      prepared = await prepareWireCall(input, true);
      observeNativeRequest(input.options?.onRequest, prepared.encoded.observation);
      response = await input.endpoint.fetch(prepared.wireCtx.url, {
        method: 'POST',
        headers: prepared.wireCtx.headers,
        body: JSON.stringify(prepared.wireCtx.body),
        signal: attemptSignal,
      });
      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new NormalizedProviderError(response.status, bodyText, response.headers, { protocol: prepared.protocol });
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.includes('text/event-stream') && (contentType.includes('application/json') || contentType.includes('+json'))) {
        let rawPayload: unknown;
        try {
          rawPayload = await response.json();
        } catch (jsonErr) {
          if (attemptSignal.aborted) throw jsonErr;
          throw new ProviderProtocolError('invalid-response');
        }
        const payload = unwrapPayload ? unwrapPayload(rawPayload) : rawPayload;
        nonStreamingFrames = prepared.driver.decodeNonStreamingFrames(payload, response.headers);
        break;
      }
      if (!response.body) {
        throw new NormalizedProviderError(502, 'Empty response body from LLM endpoint', response.headers, { protocol: prepared.protocol });
      }
      break;
    } catch (error) {
      const info = classifyProviderError(error);
      if (info.retryable && attempt < maxRetries && !signal?.aborted) {
        attempt += 1;
        chargedEarlier ||= providerFailureMayCost(error);
        const headers = error instanceof NormalizedProviderError ? new Headers(error.responseHeaders) : new Headers();
        await waitRetryDelay(headers, attempt, signal, info.retryAfterMs);
        continue;
      }
      if (chargedEarlier) markChargedEarlier(error);
      logNativeError(input, error);
      throw error;
    }
  }
  const session = prepared.driver.createDecoderSession({
    endpoint: input.endpoint,
    model: input.model,
    options: input.options,
    encoded: prepared.encoded,
  });
  let finished: ProtocolDecoderResult;
  try {
    if (nonStreamingFrames) {
      for (const frame of nonStreamingFrames) {
        for (const event of session.pushFrame(frame)) {
          yield event;
        }
      }
    } else {
      const chunkMs = input.model.streamTimeout?.chunkMs;
      const firstChunkMs = input.model.streamTimeout?.firstChunkMs;
      const sseStream = withChunkTimeout(
        parseSseStream(response.body!, attemptSignal),
        chunkMs,
        (timeoutErr) => { timeoutController.abort(timeoutErr); },
        firstChunkMs,
      );
      yield* consumeSseIntoSession(sseStream, session, unwrapPayload);
    }
    finished = session.finish();
  } catch (error) {
    if (chargedEarlier) markChargedEarlier(error);
    logNativeError(input, error);
    throw error;
  }
  input.options?.onResponse?.({
    id: response.headers.get('x-request-id') ?? '',
    timestamp: new Date(),
    modelId: input.model.id,
    headers: Object.fromEntries(response.headers.entries()),
  });
  for (const event of finished.events) {
    yield event;
  }
  yield { type: 'done', message: finished.message };
}

/** Runs a complete non-streaming language generation via native `fetch` (falls back to SSE if endpoint streams). */
export async function generateViaNativeLlm(input: NativeLlmCallInput): Promise<AssistantMessage> {
  const maxRetries = input.options?.maxRetries ?? 0;
  const signal = input.options?.signal;
  const unwrapPayload = input.endpoint.wireHook?.unwrapPayload;
  let attempt = 0;
  let chargedEarlier = false;
  let response: Response;
  let finished: ProtocolDecoderResult;
  while (true) {
    try {
      const timeoutController = new AbortController();
      const attemptSignal = AbortSignal.any(signal ? [signal, timeoutController.signal] : [timeoutController.signal]);
      const prepared = await prepareWireCall(input, false);
      observeNativeRequest(input.options?.onRequest, prepared.encoded.observation);
      const session = prepared.driver.createDecoderSession({
        endpoint: input.endpoint,
        model: input.model,
        options: input.options,
        encoded: prepared.encoded,
      });
      response = await input.endpoint.fetch(prepared.wireCtx.url, {
        method: 'POST',
        headers: prepared.wireCtx.headers,
        body: JSON.stringify(prepared.wireCtx.body),
        signal: attemptSignal,
      });
      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new NormalizedProviderError(response.status, bodyText, response.headers, { protocol: prepared.protocol });
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/event-stream') && response.body) {
        const sseStream = withChunkTimeout(
          parseSseStream(response.body, attemptSignal),
          input.model.streamTimeout?.chunkMs,
          (timeoutErr) => { timeoutController.abort(timeoutErr); },
          input.model.streamTimeout?.firstChunkMs,
        );
        for await (const event of consumeSseIntoSession(sseStream, session, unwrapPayload)) {
          if (event.type === 'text_delta' && event.text) input.options?.onTextDelta?.(event.text);
        }
      } else {
        let rawPayload: unknown;
        try {
          rawPayload = await response.json();
        } catch (jsonErr) {
          if (attemptSignal.aborted) throw jsonErr;
          throw new ProviderProtocolError('invalid-response');
        }
        const payload = unwrapPayload ? unwrapPayload(rawPayload) : rawPayload;
        const frames = prepared.driver.decodeNonStreamingFrames(payload, response.headers);
        for (const frame of frames) {
          for (const event of session.pushFrame(frame)) {
            if (event.type === 'text_delta' && event.text) input.options?.onTextDelta?.(event.text);
          }
        }
      }
      finished = session.finish();
      break;
    } catch (error) {
      const info = classifyProviderError(error);
      if (info.retryable && attempt < maxRetries && !signal?.aborted) {
        attempt += 1;
        chargedEarlier ||= providerFailureMayCost(error);
        const headers = error instanceof NormalizedProviderError ? new Headers(error.responseHeaders) : new Headers();
        await waitRetryDelay(headers, attempt, signal, info.retryAfterMs);
        continue;
      }
      if (chargedEarlier) markChargedEarlier(error);
      logNativeError(input, error);
      throw error;
    }
  }
  input.options?.onResponse?.({
    id: response.headers.get('x-request-id') ?? '',
    timestamp: new Date(),
    modelId: input.model.id,
    headers: Object.fromEntries(response.headers.entries()),
  });
  for (const event of finished.events) {
    if (event.type === 'text_delta' && event.text) input.options?.onTextDelta?.(event.text);
  }
  return finished.message;
}
