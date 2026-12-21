import { redactSecretText } from '@zhin.js/logger';
import type { AcpSessionUpdateEvent } from './client.js';

export interface ProgressReporterOptions {
  readonly agentDisplayName: string;
  readonly throttleMs: number;
  readonly send: (text: string) => Promise<void>;
  readonly now?: () => number;
}

/**
 * Throttled progress reporter for long-running ACP prompts.
 * Emits concise, secret-redacted tool-call progress lines without flooding IM rate limits.
 */
export function createThrottledProgressReporter(
  options: ProgressReporterOptions,
): (event: AcpSessionUpdateEvent) => void {
  const now = options.now ?? (() => Date.now());
  let lastSentAt = 0;
  const seenTitles = new Set<string>();

  return (event: AcpSessionUpdateEvent): void => {
    if (event.kind !== 'tool_call' && event.kind !== 'tool_call_update') return;
    const rawTitle = event.toolCall?.title?.trim();
    if (!rawTitle) return;

    const status = event.toolCall?.status?.trim();
    const key = `${event.toolCall?.toolCallId ?? rawTitle}:${status ?? ''}`;
    if (seenTitles.has(key)) return;

    const currentTime = now();
    if (options.throttleMs > 0 && lastSentAt > 0 && currentTime - lastSentAt < options.throttleMs) {
      return;
    }

    seenTitles.add(key);
    lastSentAt = currentTime;
    const suffix = status ? ` (${status})` : '';
    const safeTitle = redactSecretText(rawTitle);
    void options.send(`[ACP · ${options.agentDisplayName}] ${safeTitle}${suffix}`).catch(() => {
      // Progress notifications are best-effort and must never fail the prompt turn.
    });
  };
}
