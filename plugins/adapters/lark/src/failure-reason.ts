import { redactSecretText } from '@zhin.js/logger';

const MAX_REASON_CHARS = 300;
/** Largest non-2xx body read for its reason; a longer one is not read further (status only). */
export const MAX_FAILURE_BODY_BYTES = 64 * 1024;

/** Lark's numeric `code`; anything else (a string, an object, a huge number) is `unknown`. */
function codeText(code: unknown): string {
  return typeof code === 'number' && Number.isSafeInteger(code) ? String(code) : 'unknown';
}

/**
 * Lark's `code` and `msg` for a log or error line (#1250 b111): the account's secrets and
 * secret-shaped text are masked first, then the text is bounded (a secret across the cut is not
 * half kept).
 */
export function larkFailureReason(response: Readonly<{ code?: unknown; msg?: unknown }>, secrets: readonly (string | undefined)[]): string {
  let text = typeof response.msg === 'string' ? response.msg : '';
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) text = text.split(secret).join('***');
  }
  text = redactSecretText(text).replace(/\s+/g, ' ').trim() || 'unknown';
  if (text.length > MAX_REASON_CHARS) text = `${text.slice(0, MAX_REASON_CHARS)}…`;
  return `${text} (code ${codeText(response.code)})`;
}

/**
 * The reason a non-2xx Lark response gives (#1250 b111): its JSON body's `code` / `msg`, masked and
 * bounded, or `undefined` when the body cannot be read or carries neither.
 */
export async function larkHttpFailureReason(
  response: Readonly<{ text?: () => Promise<string>; body?: unknown; headers?: { get?: (name: string) => string | null } }>,
  secrets: readonly (string | undefined)[],
): Promise<string | undefined> {
  try {
    const raw = await boundedText(response);
    if (raw === undefined) return undefined;
    const body = JSON.parse(raw) as unknown;
    if (!body || typeof body !== 'object') return undefined;
    const { code, msg } = body as { code?: unknown; msg?: unknown };
    if (code === undefined && (typeof msg !== 'string' || !msg.trim())) return undefined;
    return larkFailureReason({ code, msg }, secrets);
  } catch {
    return undefined;
  }
}

/**
 * The body as text, read at most {@link MAX_FAILURE_BODY_BYTES}: a declared or streamed longer body
 * is cancelled and gives `undefined`, so an oversized error body is never buffered or parsed. A
 * response without a readable stream (only `text()`, which reads the whole body) gives `undefined`
 * too: its size cannot be bounded, so the error keeps the status alone.
 */
async function boundedText(
  response: Readonly<{ text?: () => Promise<string>; body?: unknown; headers?: { get?: (name: string) => string | null } }>,
): Promise<string | undefined> {
  const declared = Number(response.headers?.get?.('content-length') ?? Number.NaN);
  const stream = response.body as { getReader?: () => ReadableStreamDefaultReader<Uint8Array>; cancel?: () => Promise<void> } | null | undefined;
  if (Number.isFinite(declared) && declared > MAX_FAILURE_BODY_BYTES) {
    await stream?.cancel?.().catch(() => undefined);
    return undefined;
  }
  if (stream && typeof stream.getReader === 'function') {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FAILURE_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return undefined;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  return undefined;
}
