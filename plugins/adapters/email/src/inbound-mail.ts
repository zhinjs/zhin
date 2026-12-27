import { Readable, type Writable } from 'node:stream';
import { simpleParser, type ParsedMail } from 'mailparser';
import { htmlToText, MAX_TEXT_LENGTH } from './html-text.js';

/** The parts of mailparser's parser that hold the decoded message. They are internal, so each is checked before use. */
interface MailNode {
  contentType?: string | false;
  textContent?: string;
  children?: MailNode[];
}
interface MailParserState {
  tree?: MailNode | false;
  hasText?: boolean;
  hasHtml?: boolean;
  options?: { skipTextToHtml?: boolean };
  getTextContent?(): { text?: string };
}

function hasPlainText(node: MailNode): boolean {
  return (node.contentType === 'text/plain' && Boolean(node.textContent?.trim())) || (node.children ?? []).some(hasPlainText);
}

/** Replaces every HTML part that has no plain text alternative with its text. Returns whether there was one. */
function convertHtmlParts(root: MailNode): boolean {
  let converted = false;
  // Shared by all parts, so that many of them cannot add up to more than one may hold.
  let remaining = MAX_TEXT_LENGTH;
  const pending = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.contentType === 'text/html' && node.textContent) {
      node.textContent = remaining > 0 ? htmlToText(node.textContent, remaining) : '';
      remaining -= node.textContent.length;
      node.contentType = 'text/plain';
      converted = true;
    }
    if (node.contentType !== 'multipart/alternative' || !hasPlainText(node)) pending.push(...[...node.children ?? []].reverse());
  }
  return converted;
}

/** The text of the message with its HTML parts converted, or undefined when the parser's state is not as expected. */
function convertedText(parser: MailParserState | undefined, text: string | undefined): string | undefined {
  if (!parser?.tree || !parser.options || typeof parser.getTextContent !== 'function') return undefined;
  try {
    if (!convertHtmlParts(parser.tree)) return text ?? '';
    parser.hasText = true;
    parser.hasHtml = false;
    parser.options.skipTextToHtml = true;
    return parser.getTextContent().text ?? '';
  } catch { return undefined; }
}

/**
 * Parses a received message without mailparser's own HTML-to-text conversion. That conversion is
 * synchronous and can take far longer than the size of the message suggests, while {@link htmlToText}
 * stays proportional to it.
 *
 * A limit of 0 makes mailparser skip the conversion. Only the parser still knows which HTML parts have no
 * plain text and where they belong, so it is taken from the stream it reads.
 */
export async function parseInboundMail(source: Buffer | string): Promise<ParsedMail> {
  let parser: MailParserState | undefined;
  const input = Readable.from([Buffer.from(source)]);
  const pipe = input.pipe.bind(input);
  input.pipe = <T extends NodeJS.WritableStream>(destination: T, options?: { end?: boolean }): T => {
    parser = destination as unknown as MailParserState;
    return pipe(destination as unknown as Writable, options) as unknown as T;
  };
  const parsed = await simpleParser(input, { maxHtmlLengthToParse: 0 });
  const { textConversionError: _skipped, ...mail } = parsed;
  if (!mail.html) return mail;
  const complete = !parsed.textConversionError && mail.text?.trim();
  const text = convertedText(parser, mail.text) ?? (complete ? mail.text : htmlToText(mail.html));
  return { ...mail, text };
}
