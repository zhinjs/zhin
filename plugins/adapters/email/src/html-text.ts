import { decodeHTML, decodeHTMLAttribute } from 'entities';

const MAX_TEXT_LENGTH = 2 * 1024 * 1024;
const MAX_LIST_INDENT = 8;

/** Elements that start on a new line, and those that also leave a blank line around them. */
const LINE_TAGS = new Set(['address', 'article', 'aside', 'body', 'button', 'caption', 'center', 'dd', 'details', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'hr', 'html', 'legend', 'li', 'main', 'nav', 'option', 'section',
  'summary', 'table', 'tbody', 'tfoot', 'thead', 'tr']);
const PARAGRAPH_TAGS = new Set(['blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'p', 'pre', 'ul']);
/** Elements whose content is not part of the message. */
const HIDDEN_CONTENT_END: Readonly<Record<string, RegExp>> = {
  script: /<\/script(?=[\s/>])/gi,
  style: /<\/style(?=[\s/>])/gi,
  title: /<\/title(?=[\s/>])/gi,
};
const ATTRIBUTE_TAGS = new Set(['a', 'img', 'ol']);

interface Tag {
  readonly name: string;
  readonly closing: boolean;
  readonly attributes: ReadonlyMap<string, string>;
  /** Index after the closing `>`. */
  readonly end: number;
}

const isBlank = (character: string | undefined) => character !== undefined && /[ \t\r\n\f]/.test(character);

/**
 * Splits HTML into tags the way browsers do. Received HTML is often invalid, so a `<` that starts no tag
 * is text, and quotes only count where an attribute value begins.
 */
class TagReader {
  /** Quotes known not to occur any more, so that the rest of the input is not searched again for each tag. */
  readonly #exhausted = new Set<string>();

  constructor(private readonly html: string) {}

  /** Reads the tag at `start`, or returns undefined when the input ends inside it. */
  read(start: number): Tag | undefined {
    const { html } = this;
    const closing = html[start + 1] === '/';
    let i = start + (closing ? 2 : 1);
    const nameStart = i;
    while (i < html.length && !isBlank(html[i]) && html[i] !== '/' && html[i] !== '>') i++;
    const name = html.slice(nameStart, i).toLowerCase();
    const keep = !closing && ATTRIBUTE_TAGS.has(name);
    const attributes = new Map<string, string>();
    while (i < html.length) {
      while (isBlank(html[i]) || html[i] === '/') i++;
      if (html[i] === '>') return { name, closing, attributes, end: i + 1 };
      const attributeStart = i++;
      while (i < html.length && !isBlank(html[i]) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') i++;
      const attributeEnd = i;
      while (isBlank(html[i])) i++;
      if (html[i] !== '=') continue;
      i++;
      while (isBlank(html[i])) i++;
      let valueStart = i;
      const quote = html[i];
      const close = quote === '"' || quote === "'" ? this.#closingQuote(quote, i + 1) : -1;
      if (close >= 0) valueStart++;
      else while (i < html.length && !isBlank(html[i]) && html[i] !== '>') i++;
      const valueEnd = close >= 0 ? close : i;
      if (close >= 0) i = close + 1;
      if (!keep) continue;
      const attribute = html.slice(attributeStart, attributeEnd).toLowerCase();
      if (!attributes.has(attribute)) attributes.set(attribute, decodeHTMLAttribute(html.slice(valueStart, valueEnd)));
    }
    return undefined;
  }

  #closingQuote(quote: string, from: number): number {
    if (this.#exhausted.has(quote)) return -1;
    const index = this.html.indexOf(quote, from);
    if (index < 0) this.#exhausted.add(quote);
    return index;
  }
}

/** Collects text and turns the requested breaks, spaces and prefixes into output only once text follows them. */
class TextWriter {
  readonly parts: string[] = [];
  length = 0;
  #breaks = 0;
  #space = false;
  #separator = false;
  #prefix = '';
  #rowHasText = false;

  breakLines(count: number): void { this.#breaks = Math.max(this.#breaks, count); }
  lineBreak(): void { this.#breaks = Math.min(2, this.#breaks + 1); }
  prefix(value: string): void { this.#prefix = value; }
  startRow(): void { this.#rowHasText = false; this.#separator = false; }
  startCell(): void { this.#space = true; this.#separator = this.#rowHasText; }

  text(value: string): void {
    const collapsed = value.replace(/[ \t\r\n\f\u00a0]+/g, ' ');
    const content = collapsed.trim();
    if (!content) { this.#space ||= collapsed !== ''; return; }
    if (collapsed.startsWith(' ')) this.#space = true;
    this.#write(content);
    this.#space = collapsed.endsWith(' ');
  }

  /** Writes text with its own whitespace. */
  preformatted(value: string): void { if (value) this.#write(value); }

  /** Adds to the text just written, before any requested break. */
  append(value: string): void { this.parts.push(value); this.length += value.length; }

  #write(content: string): void {
    let before = '';
    if (this.length > 0) before = this.#breaks > 0 ? '\n'.repeat(this.#breaks) : this.#separator ? ' | ' : this.#space && !this.#prefix ? ' ' : '';
    this.append(before + this.#prefix + content);
    this.#breaks = 0; this.#space = false; this.#separator = false; this.#prefix = ''; this.#rowHasText = true;
  }
}

/** Links worth showing: portable, absolute and without embedded credentials. */
function linkTarget(href: string | undefined): string | undefined {
  const target = href?.trim();
  if (!target || /\s/.test(target)) return undefined;
  try {
    const url = new URL(target);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) && !url.username && !url.password ? target : undefined;
  } catch { return undefined; }
}

const withoutScheme = (value: string) => value.replace(/^(?:https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '');

/**
 * Received HTML → readable text. The sender controls the input, so this is one forward pass whose time
 * is proportional to the length of the input, whatever its nesting.
 */
export function htmlToText(html: string): string {
  const reader = new TagReader(html);
  const writer = new TextWriter();
  const lists: Array<{ readonly ordered: boolean; next: number }> = [];
  let anchor: { readonly target: string; readonly start: number } | undefined;
  let preformatted = false;

  const text = (value: string) => {
    const decoded = decodeHTML(value);
    if (preformatted) writer.preformatted(decoded.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' '));
    else writer.text(decoded);
  };

  for (let i = 0; i < html.length && writer.length <= MAX_TEXT_LENGTH;) {
    // A `<` that opens nothing belongs to the text around it.
    const markup = /<(?=[a-z!?]|\/[a-z])/gi;
    markup.lastIndex = i;
    const start = markup.exec(html)?.index ?? html.length;
    if (start > i) text(html.slice(i, start));
    if (start === html.length) break;
    if (html[start + 1] === '!' || html[start + 1] === '?') {
      const comment = html.startsWith('<!--', start) && !html.startsWith('<!-->', start);
      const end = html.indexOf(comment ? '-->' : '>', start + 2);
      if (end < 0) break;
      i = end + (comment ? 3 : 1);
      continue;
    }
    const tag = reader.read(start);
    if (!tag) break;
    i = tag.end;
    const { name, closing, attributes } = tag;

    const hiddenEnd = closing || !Object.hasOwn(HIDDEN_CONTENT_END, name) ? undefined : HIDDEN_CONTENT_END[name];
    if (hiddenEnd) {
      hiddenEnd.lastIndex = i;
      const end = hiddenEnd.exec(html);
      if (!end) break;
      i = end.index;
      continue;
    }

    if (name === 'br') { writer.lineBreak(); continue; }
    if (PARAGRAPH_TAGS.has(name)) writer.breakLines(lists.length > (closing ? 1 : 0) && (name === 'ul' || name === 'ol') ? 1 : 2);
    else if (LINE_TAGS.has(name)) writer.breakLines(1);

    if (name === 'a') {
      if (anchor) {
        const label = writer.parts.slice(anchor.start).join('').trim();
        if (!label) writer.text(anchor.target);
        else if (withoutScheme(label) !== withoutScheme(anchor.target)) writer.append(` (${anchor.target})`);
      }
      const target = closing ? undefined : linkTarget(attributes.get('href'));
      anchor = target ? { target, start: writer.parts.length } : undefined;
    } else if (name === 'img' && !closing) {
      const alt = attributes.get('alt')?.trim();
      const trackingPixel = /^[01](?:px)?$/.test(attributes.get('width') ?? '') || /^[01](?:px)?$/.test(attributes.get('height') ?? '');
      if (alt) writer.text(`[图片：${alt}]`);
      else if (!trackingPixel) writer.text('[图片]');
    } else if (name === 'ul' || name === 'ol') {
      if (closing) lists.pop();
      else {
        const first = Number(attributes.get('start') ?? 1);
        lists.push({ ordered: name === 'ol', next: Number.isSafeInteger(first) ? first : 1 });
      }
    } else if (name === 'li') {
      const list = lists.at(-1);
      const indent = '  '.repeat(Math.min(MAX_LIST_INDENT, Math.max(0, lists.length - 1)));
      writer.prefix(closing ? '' : `${indent}${list?.ordered ? `${list.next++}.` : '-'} `);
    } else if (name === 'tr') writer.startRow();
    else if ((name === 'td' || name === 'th') && !closing) writer.startCell();
    else if (name === 'pre') preformatted = !closing;
    else if (/^h[1-6]$/.test(name)) writer.prefix(closing ? '' : `${'#'.repeat(Number(name[1]))} `);
  }
  const result = writer.parts.join('').trim();
  return result.length > MAX_TEXT_LENGTH ? `${result.slice(0, MAX_TEXT_LENGTH)}\n\n[内容过长，已省略后续内容]` : result;
}
