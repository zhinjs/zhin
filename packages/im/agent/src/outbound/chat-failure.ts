/**
 * What the bot says in a chat when a turn failed.
 *
 * A group member does not explain its outages: it says it lagged and asks again. Members get only
 * that line; the owner (master), who runs the bot, also gets a short cause in brackets. The full
 * error stays in the logs, and non-chat origins keep the precise operator messages.
 */
import { providerFailureKind, type FinishFailureKind, type ProviderErrorKind } from '@zhin.js/ai';
import { createTranslator, type Locale } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export type ChatFailureKind =
  | ProviderErrorKind
  | FinishFailureKind
  /** The reply could not be put into the message format. */
  | 'format'
  /** The whole turn timed out. */
  | 'turn_timeout'
  /** Any other turn error; `detail` carries its message for the owner. */
  | 'turn_error';

const messages = createTranslator({ "zh-CN": localeZhCN.outbound["chat-failure"], en: localeEn.outbound["chat-failure"] });
type MessageKey = Parameters<ReturnType<typeof messages>>[0];
const TRANSIENT_LINES = ['transient1', 'transient2', 'transient3'] as const;
const TIRED_LINES = ['tired1', 'tired2'] as const;
const CONFUSED_LINES = ['confused'] as const;
const REFUSE_LINES = ['refuse'] as const;

const LINES: Readonly<Record<ChatFailureKind, readonly MessageKey[]>> = {
  rate_limit: TRANSIENT_LINES, timeout: TRANSIENT_LINES, no_response: TRANSIENT_LINES, server: TRANSIENT_LINES, network: TRANSIENT_LINES,
  empty_response: TRANSIENT_LINES, malformed_tool_call: TRANSIENT_LINES, provider_error: TRANSIENT_LINES,
  length: TRANSIENT_LINES, invalid_response: TRANSIENT_LINES, bad_request: TRANSIENT_LINES, unknown: TRANSIENT_LINES, format: TRANSIENT_LINES,
  turn_timeout: TRANSIENT_LINES, turn_error: TRANSIENT_LINES,
  quota_exhausted: TIRED_LINES, billing: TIRED_LINES, budget_exhausted: TIRED_LINES, auth: TIRED_LINES, non_json_response: TIRED_LINES,
  context_overflow: CONFUSED_LINES,
  safety_block: REFUSE_LINES,
  aborted: [],
};

export interface ChatFailureOptions {
  readonly locale?: Locale;
  /** The sender is the bot's owner: append the cause. */
  readonly master?: boolean;
  /** Error message for `turn_error`, shown to the owner only (clipped). */
  readonly detail?: string;
  /** 0 ≤ value < 1, for choosing a line; defaults to Math.random. */
  readonly random?: number;
}

/** The chat line for a failure; '' when the bot should say nothing (a cancelled request). */
export function chatFailureLine(kind: ChatFailureKind, options: ChatFailureOptions = {}): string {
  const lines = LINES[kind];
  if (lines.length === 0) return '';
  const line = messages(options.locale)(lines[Math.floor((options.random ?? Math.random()) * lines.length)] ?? lines[0]!);
  if (!options.master) return line;
  const cause = kind === 'turn_error' ? clip(options.detail) : kind === 'aborted' ? undefined : messages(options.locale)(kind);
  return cause ? messages(options.locale)('withCause', { line, cause }) : line;
}

/** Kind of a user-safe failure message from the provider layer; `unknown` for anything else. */
export function chatFailureKindOf(errorMessage: string | undefined): ChatFailureKind {
  return providerFailureKind(errorMessage) ?? 'unknown';
}

function clip(detail: string | undefined): string | undefined {
  const text = detail?.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}
