import type { QqOutboundElem, QqOutboundMessage } from './outbound.js';

/** Invisible, no line break: keeps the text readable while QQ no longer reads it as markup. */
const WORD_JOINER = '\u2060';

/** Text is never a mention or an action: only the matching segment is. */
export function literalQqText(text: string): string {
  return withoutQqBroadcast(text.replace(/<(?=qqbot-|@)/gi, `<${WORD_JOINER}`));
}

/** Markdown keeps QQ's other markup; a mention of everyone needs a `mention` segment. */
export function withoutQqBroadcast(markdown: string): string {
  return markdown
    .replace(/<(?=qqbot-at-everyone|@!?all)/gi, `<${WORD_JOINER}`)
    .replace(/@(?=!?everyone)/gi, `@${WORD_JOINER}`);
}

/**
 * QQ shows the text pieces of one message as one text. When `before` ends inside what could be markup,
 * the next piece starts with the joiner, so both read as they do apart.
 */
export function continueQqText(before: string, text: string): string {
  return text && /(?:<[@!\w-]*|@!?[a-z]*)$/i.test(before.slice(-40)) ? WORD_JOINER + text : text;
}

/**
 * The SDK reads a bare string as a template and turns `<…>` in it into message elements. What we send
 * as a string is message text, so it goes out as a text element whenever it contains a bracket.
 */
export function qqTextAsElement(message: QqOutboundMessage): QqOutboundMessage {
  const wrap = (part: string | QqOutboundElem): string | QqOutboundElem =>
    typeof part === 'string' && part.includes('<') ? { type: 'text', data: { text: part } } : part;
  return Array.isArray(message) ? message.map(wrap) : wrap(message as string | QqOutboundElem);
}
