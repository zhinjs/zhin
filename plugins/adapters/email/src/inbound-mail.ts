import { Readable, type Writable } from 'node:stream';
import { simpleParser, type ParsedMail } from 'mailparser';
import { htmlToText } from './html-text.js';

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

/** Replaces every HTML part that has no plain text alternative with its text. */
function convertHtmlParts(root: MailNode): void {
  const pending = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.contentType === 'text/html') {
      node.textContent = htmlToText(node.textContent ?? '');
      node.contentType = 'text/plain';
    }
    if (node.contentType !== 'multipart/alternative') pending.push(...node.children ?? []);
  }
}

function textWithConvertedParts(parser: MailParserState | undefined): string | undefined {
  if (!parser?.tree || !parser.options || typeof parser.getTextContent !== 'function') return undefined;
  convertHtmlParts(parser.tree);
  parser.hasText = true;
  parser.hasHtml = false;
  parser.options.skipTextToHtml = true;
  return parser.getTextContent().text;
}

/**
 * Parses a received message without mailparser's own HTML-to-text conversion. That conversion is
 * synchronous and can take far longer than the size of the message suggests, while {@link htmlToText}
 * stays proportional to it.
 *
 * A limit of 0 makes mailparser skip the conversion and report through `textConversionError` that an HTML
 * part was needed as text. Only the parser still knows which part that was and where it belongs, so it is
 * taken from the stream it reads.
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
  if (!parsed.textConversionError) return parsed;
  const { textConversionError: _skipped, ...mail } = parsed;
  return { ...mail, text: textWithConvertedParts(parser) ?? (mail.html ? htmlToText(mail.html) : mail.text) };
}
