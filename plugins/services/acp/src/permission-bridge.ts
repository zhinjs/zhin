import { randomUUID } from 'node:crypto';
import { redactSecretText } from '@zhin.js/logger';
import type { ToolQuestionPort } from '@zhin.js/tool';
import type {
  AcpPermissionDecision,
  AcpPermissionHandler,
  AcpPermissionRequest,
} from './client.js';

const MAX_INPUT_PREVIEW_CHARS = 240;
const SENSITIVE_KEY_RE = /(secret|token|password|passwd|api[_-]?key|auth|credential|cookie|private[_-]?key)/i;

function sanitizeForDisplay(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[…]';
  if (typeof value === 'string') return redactSecretText(value);
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => sanitizeForDisplay(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED]' : sanitizeForDisplay(entry, depth + 1);
    }
    return out;
  }
  return value;
}

function formatRawInputPreview(rawInput: unknown): string | undefined {
  if (rawInput === undefined || rawInput === null) return undefined;
  let text: string;
  if (typeof rawInput === 'string') {
    text = redactSecretText(rawInput.trim());
  } else {
    try {
      text = redactSecretText(JSON.stringify(sanitizeForDisplay(rawInput)));
    } catch {
      return undefined;
    }
  }
  if (!text) return undefined;
  return text.length > MAX_INPUT_PREVIEW_CHARS
    ? `${text.slice(0, MAX_INPUT_PREVIEW_CHARS)}…`
    : text;
}

export function formatPermissionQuestion(
  agentDisplayName: string,
  request: AcpPermissionRequest,
): string {
  const rawTitle = request.toolCall?.title?.trim() || request.toolCall?.kind || '执行操作';
  const title = redactSecretText(rawTitle);
  const lines = [
    `[ACP · ${agentDisplayName}] 请求授权：${title}`,
  ];
  const preview = formatRawInputPreview(request.toolCall?.rawInput);
  if (preview) {
    lines.push(`详情：${preview}`);
  }
  lines.push('请选择是否允许（超时自动拒绝）：');
  return lines.join('\n');
}

/**
 * Bridge ACP `session/request_permission` to Zhin's `ToolQuestionPort` (used by `acp__send`).
 * Always fails closed (`{ outcome: 'cancelled' }`) when no question port is available,
 * when aborted, on timeout, or on any error.
 */
export function createToolQuestionPermissionBridge(options: Readonly<{
  readonly agentDisplayName: string;
  readonly question?: ToolQuestionPort;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}>): AcpPermissionHandler {
  return async (request: AcpPermissionRequest): Promise<AcpPermissionDecision> => {
    if (!options.question || request.options.length === 0 || options.signal.aborted) {
      return { outcome: 'cancelled' };
    }

    const labels = request.options.map((opt) => opt.name);
    try {
      const answer = await options.question.ask({
        requestId: `acp-perm-${randomUUID()}`,
        question: formatPermissionQuestion(options.agentDisplayName, request),
        type: 'pick',
        options: labels,
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });

      if (answer.type === 'pick') {
        const picked = request.options[answer.index]
          ?? request.options.find((opt) => opt.name === answer.value);
        if (picked) {
          return { outcome: 'selected', optionId: picked.optionId };
        }
      }
      return { outcome: 'cancelled' };
    } catch {
      return { outcome: 'cancelled' };
    }
  };
}

export type CommandChooseFn = (
  question: string,
  choices: readonly Readonly<{ readonly label: string; readonly value: string }>[],
  options?: Readonly<{ readonly timeoutMs?: number }>,
) => Promise<string | undefined>;

/**
 * Bridge ACP `session/request_permission` to Zhin's `CommandContext.choose`
 * (used by direct `acp <prompt>` IM commands). Always fails closed on timeout or error.
 */
export function createCommandChoosePermissionBridge(options: Readonly<{
  readonly agentDisplayName: string;
  readonly choose?: CommandChooseFn;
  readonly timeoutMs: number;
}>): AcpPermissionHandler {
  return async (request: AcpPermissionRequest): Promise<AcpPermissionDecision> => {
    if (!options.choose || request.options.length === 0) {
      return { outcome: 'cancelled' };
    }

    const choices = request.options.map((opt) => ({
      label: opt.name,
      value: opt.optionId,
    }));

    try {
      const selected = await options.choose(
        formatPermissionQuestion(options.agentDisplayName, request),
        choices,
        { timeoutMs: options.timeoutMs },
      );
      if (selected && request.options.some((opt) => opt.optionId === selected)) {
        return { outcome: 'selected', optionId: selected };
      }
      return { outcome: 'cancelled' };
    } catch {
      return { outcome: 'cancelled' };
    }
  };
}
