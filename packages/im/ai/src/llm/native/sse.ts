/**
 * Zero-dependency Server-Sent Events (SSE) stream parser for native LLM protocols.
 */

export interface SseEvent {
  readonly event?: string;
  readonly data: string;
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

  const flush = (): SseEvent | undefined => {
    if (dataLines.length === 0 && eventName === undefined) return undefined;
    const event: SseEvent = {
      ...(eventName !== undefined ? { event: eventName } : {}),
      data: dataLines.join('\n'),
    };
    eventName = undefined;
    dataLines = [];
    return event;
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let lineEnd = buffer.indexOf('\n');
      while (lineEnd >= 0) {
        let line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);

        if (line === '') {
          const emitted = flush();
          if (emitted) yield emitted;
        } else if (line.startsWith(':')) {
          // SSE comment / keepalive
        } else {
          const colon = line.indexOf(':');
          const field = colon >= 0 ? line.slice(0, colon) : line;
          let fieldValue = colon >= 0 ? line.slice(colon + 1) : '';
          if (fieldValue.startsWith(' ')) fieldValue = fieldValue.slice(1);
          if (field === 'event') eventName = fieldValue;
          else if (field === 'data') dataLines.push(fieldValue);
        }
        lineEnd = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      for (const rawLine of buffer.split(/\r?\n/u)) {
        if (rawLine === '') {
          const emitted = flush();
          if (emitted) yield emitted;
        } else if (rawLine.startsWith('event:')) {
          eventName = rawLine.slice(6).trimStart();
        } else if (rawLine.startsWith('data:')) {
          dataLines.push(rawLine.slice(5).trimStart());
        }
      }
    }
    const tail = flush();
    if (tail) yield tail;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
