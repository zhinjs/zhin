/**
 * Zero-dependency Server-Sent Events (SSE) stream parser for native LLM protocols.
 */

export interface SseEvent {
  readonly event?: string;
  readonly data: string;
}

const MAX_SSE_EVENT_BYTES = 16 * 1024 * 1024;

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return new DOMException(typeof signal.reason === 'string' ? signal.reason : 'Aborted', 'AbortError');
}

/** Parses an HTTP `text/event-stream` ReadableStream into discrete SSE events. */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];
  let dataBytes = 0;

  const onAbort = () => {
    void reader.cancel(signal ? abortError(signal) : undefined).catch(() => undefined);
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
      reader.releaseLock();
      throw abortError(signal);
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  const flush = (): SseEvent | undefined => {
    if (dataLines.length === 0 && eventName === undefined) return undefined;
    const event: SseEvent = {
      ...(eventName !== undefined ? { event: eventName } : {}),
      data: dataLines.join('\n'),
    };
    eventName = undefined;
    dataLines = [];
    dataBytes = 0;
    return event;
  };

  const processLine = (line: string): SseEvent | undefined => {
    if (line === '') return flush();
    if (line.startsWith(':')) return undefined;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    let fieldValue = colon >= 0 ? line.slice(colon + 1) : '';
    if (fieldValue.startsWith(' ')) fieldValue = fieldValue.slice(1);
    if (field === 'event') {
      eventName = fieldValue;
    } else if (field === 'data') {
      dataBytes += fieldValue.length;
      if (dataBytes > MAX_SSE_EVENT_BYTES) {
        throw new Error(`SSE event exceeded maximum size (${MAX_SSE_EVENT_BYTES} bytes)`);
      }
      dataLines.push(fieldValue);
    }
    return undefined;
  };

  try {
    while (true) {
      if (signal?.aborted) throw abortError(signal);
      const { value, done } = await reader.read();
      if (signal?.aborted) throw abortError(signal);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_SSE_EVENT_BYTES) {
        throw new Error(`SSE line buffer exceeded maximum size (${MAX_SSE_EVENT_BYTES} bytes)`);
      }

      let lineEnd = buffer.indexOf('\n');
      while (lineEnd >= 0) {
        let line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        const emitted = processLine(line);
        if (emitted) yield emitted;
        lineEnd = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      for (const rawLine of buffer.split(/\r?\n/u)) {
        const emitted = processLine(rawLine);
        if (emitted) yield emitted;
      }
    }
    const tail = flush();
    if (tail) yield tail;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
