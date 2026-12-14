import { relativizeCwdPaths, stripHallucinatedToolCalls, stripLeakedParticipantHeaders } from '@zhin.js/ai';
import { looksLikeInternalToolDump } from './tool-calls-user-format.js';

export { stripHallucinatedToolCalls };

/** Strip `<think>...</think>` blocks that some reasoning models embed in content. */
export function stripThinkBlocks(text: string): string {
  let out = '';
  let cursor = 0;
  const lower = text.toLowerCase();
  while (cursor < text.length) {
    const start = lower.indexOf('<think>', cursor);
    if (start < 0) break;
    const end = lower.indexOf('</think>', start + '<think>'.length);
    if (end < 0) break;
    out += text.slice(cursor, start);
    cursor = end + '</think>'.length;
    while (cursor < text.length && /\s/.test(text[cursor]!)) cursor++;
  }
  return (out + text.slice(cursor)).trim();
}

const RAW_TOOL_MARKUP_RE =
  /DSML|tool_calls>|<\|?tool_calls\|?>|<tool_call\b|<tool_result\b|<function=|<<<tool_call>>>|<\|plugin\|>/i;

/**
 * True when text still looks like model-emitted tool XML/DSML (not user-facing prose).
 */
export function looksLikeRawToolMarkup(text: string): boolean {
  return RAW_TOOL_MARKUP_RE.test(text);
}

export interface SanitizeAssistantReplyOptions {
  /** Fallback when stripped content is empty or still markup (e.g. tool-run summary). */
  toolSummary?: string;
  emptyMessage?: string;
  /** 项目根目录，默认 `process.cwd()` */
  cwd?: string;
}

/**
 * 递归解开整段 JSON 字符串字面量（`"你好\\n"` / `"\\"…\\""`）。
 * 弱模型在 JSON 出站提示下常把正文包成 string，而非 `{"text":…}` 对象。
 */
export function unwrapJsonStringLayers(raw: string, maxDepth = 8): string {
  let current = raw;
  for (let depth = 0; depth < maxDepth; depth++) {
    const trimmed = current.trim();
    if (trimmed.length < 2 || trimmed[0] !== '"') {
      return depth === 0 ? raw : current;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed !== 'string') {
        return depth === 0 ? raw : current;
      }
      current = parsed;
    } catch {
      return depth === 0 ? raw : current;
    }
  }
  return current;
}

function outboundText(text: string, cwd?: string): string {
  return relativizeCwdPaths(text, cwd);
}

const DEFAULT_EMPTY_REPLY =
  '抱歉，模型返回了无效的工具调用格式，未能生成可读回复。请重试或换一种说法。';

/**
 * Single outbound gate: strip think/tool markup, reject raw DSML/XML, then fallback.
 */
export function sanitizeAssistantReply(
  raw: string,
  options: SanitizeAssistantReplyOptions = {},
): string {
  return sanitizeAssistantReplyDetailed(raw, options).text;
}

/**
 * {@link sanitizeAssistantReply}, also saying where the text came from (#1250 b33): the model's own reply,
 * the tool summary (`toolSummary`), or the empty-reply message.
 */
export function sanitizeAssistantReplyDetailed(
  raw: string,
  options: SanitizeAssistantReplyOptions = {},
): { text: string; source: 'model' | 'summary' | 'empty' } {
  const cwd = options.cwd;
  const stripped = stripLeakedParticipantHeaders(
    stripHallucinatedToolCalls(stripThinkBlocks(unwrapJsonStringLayers(raw))),
  );
  const summary = options.toolSummary?.trim() ?? '';

  if (looksLikeInternalToolDump(stripped) && summary && !looksLikeRawToolMarkup(summary)) {
    return { text: outboundText(summary, cwd), source: 'summary' };
  }

  if (stripped && !looksLikeRawToolMarkup(stripped) && !looksLikeInternalToolDump(stripped)) {
    return { text: outboundText(stripped, cwd), source: 'model' };
  }

  if (summary && !looksLikeRawToolMarkup(summary)) {
    return { text: outboundText(summary, cwd), source: 'summary' };
  }

  return { text: outboundText(options.emptyMessage ?? DEFAULT_EMPTY_REPLY, cwd), source: 'empty' };
}
