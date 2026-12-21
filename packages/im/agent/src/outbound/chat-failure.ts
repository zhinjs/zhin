/**
 * What the bot says in a chat when a turn failed.
 *
 * A group member does not explain its outages: it says it lagged and asks again. Members get only
 * that line; the owner (master), who runs the bot, also gets a short cause in brackets. The full
 * error stays in the logs, and non-chat origins keep the precise operator messages.
 */
import { providerFailureKind, type FinishFailureKind, type ProviderErrorKind } from '@zhin.js/ai';
import { createTranslator, type Locale } from '@zhin.js/kernel';

export type ChatFailureKind =
  | ProviderErrorKind
  | FinishFailureKind
  /** The reply could not be put into the message format. */
  | 'format'
  /** The whole turn timed out. */
  | 'turn_timeout'
  /** Any other turn error; `detail` carries its message for the owner. */
  | 'turn_error';

const messages = createTranslator({
  "zh-CN": {
    transient1: '刚卡了一下，你再说一遍？',
    transient2: '脑子短路了一下，再问我一次',
    transient3: '刚走神了，你再说一次',
    tired1: '今天先歇会儿，晚点再找我',
    tired2: '有点累了，晚点再聊',
    confused: '这段聊太长了我有点乱，换个说法？',
    refuse: '这个我不接',
    rate_limit: '模型限流',
    timeout: '模型超时',
    no_response: '模型服务无响应',
    server: '模型服务不可用',
    network: '连不上模型服务',
    empty_response: '模型回了空',
    malformed_tool_call: '工具调用格式坏了',
    provider_error: '模型中途出错',
    length: '输出超长',
    bad_request: '模型拒绝了请求',
    unknown: '模型调用失败',
    format: '回复格式没对上',
    turn_timeout: '处理超时',
    quota_exhausted: '模型额度用完了',
    billing: '模型账户欠费',
    auth: '模型 API 密钥有问题',
    non_json_response: '服务返回的不是 JSON（可能少了 /v1）',
    invalid_response: '模型回的格式不对',
    context_overflow: '上下文超长',
    safety_block: '内容被模型拦截',
    withCause: '{line}（{cause}）',
  },
  en: {
    transient1: 'I got stuck for a moment. Could you try again?',
    transient2: 'I lost my train of thought. Could you ask again?',
    transient3: 'I missed that. Could you say it again?',
    tired1: 'I need a break. Please try again later.',
    tired2: 'I cannot continue right now. Let us try again later.',
    confused: 'This conversation has grown too long. Could you rephrase that?',
    refuse: 'I cannot help with that.',
    rate_limit: 'Model rate limit',
    timeout: 'Model timeout',
    no_response: 'Model service not responding',
    server: 'Model service unavailable',
    network: 'Cannot reach the model service',
    empty_response: 'Empty model response',
    malformed_tool_call: 'Malformed tool call',
    provider_error: 'Model stream failed',
    length: 'Output limit reached',
    bad_request: 'Model rejected the request',
    unknown: 'Model request failed',
    format: 'Invalid reply format',
    turn_timeout: 'Turn timeout',
    quota_exhausted: 'Model quota exhausted',
    billing: 'Model account billing issue',
    auth: 'Model API credentials rejected',
    non_json_response: 'The model service did not return JSON (is /v1 missing from its address?)',
    invalid_response: 'Unusable model answer',
    context_overflow: 'Context limit exceeded',
    safety_block: 'Blocked by model safety policy',
    withCause: '{line} ({cause})',
  },
});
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
  quota_exhausted: TIRED_LINES, billing: TIRED_LINES, auth: TIRED_LINES, non_json_response: TIRED_LINES,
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
