import { simpleParser, type ParsedMail } from 'mailparser';
import { htmlToText } from './protocol.js';

/**
 * Parses a received message without mailparser's own HTML-to-text conversion. That conversion is
 * synchronous and can take far longer than the size of the message suggests, while {@link htmlToText}
 * stays proportional to it.
 *
 * A limit of 0 makes mailparser skip the conversion and report each HTML part it needed as text through
 * `textConversionError`. `html` then holds the whole message, plain text parts included, in order.
 */
export async function parseInboundMail(source: Buffer | string): Promise<ParsedMail> {
  const parsed = await simpleParser(source, { maxHtmlLengthToParse: 0 });
  if (!parsed.textConversionError) return parsed;
  const { textConversionError: _skipped, ...mail } = parsed;
  return { ...mail, text: mail.html ? htmlToText(mail.html) : mail.text };
}
