/** Invisible, no line break: keeps the text readable while GitHub no longer reads it as a mention. */
const WORD_JOINER = '\u2060';

/** What a `mention` segment may name: a login, or one team as `org/team`. */
const MENTION_TARGET = /^[a-z\d][a-z\d_-]{0,99}(?:\/[a-z\d][\w.-]{0,99})?$/i;

/** Offsets `[start, end)` into a comment body. */
export type TextRange = readonly [start: number, end: number];

/** `@target` of a `mention` segment; undefined when it names nobody on GitHub (`all` is an ordinary login there). */
export function githubMention(target: unknown): string | undefined {
  const login = String(target ?? '').trim().replace(/^@/, '');
  return login !== 'all' && MENTION_TARGET.test(login) ? `@${login}` : undefined;
}

/**
 * A comment names people only where a `mention` segment does (`mentions`, in ascending order). Every
 * other `@` stays readable without notifying. Code is left alone: GitHub reads no mention there, and an
 * invisible character would break a copied `npm i @scope/name`.
 */
export function withoutGithubMentions(body: string, mentions: readonly TextRange[]): string {
  const kept = [...codeRanges(body), ...mentions].sort((a, b) => a[0] - b[0]);
  let result = '';
  let cursor = 0;
  let next = 0;
  // An `@` also comes from a character reference: Markdown decodes it before GitHub looks for mentions.
  const at = /@(?![ \t])|&(?:#0*64(?!\d);?|#x0*40(?![\da-f]);?|commat;)/gi;
  const links = linkRanges(body);
  let link = 0;
  for (const match of body.matchAll(at)) {
    const start = match.index;
    const end = start + match[0].length;
    while (next < kept.length && kept[next]![1] <= start) next += 1;
    if (next < kept.length && kept[next]![0] <= start) continue;
    if (match[0] === '@' && followsWord(body, start)) continue;
    while (link < links.length && links[link]![1] <= start) link += 1;
    const inLink = link < links.length && links[link]![0] <= start;
    // `%40` is the same address; an invisible character would be another one.
    result += body.slice(cursor, start) + (inLink ? '%40' : match[0] + WORD_JOINER);
    cursor = end;
  }
  result += body.slice(cursor);
  return result;
}

/** Text that directly follows a mention must not extend it: `@org` + `/team`, `@al` + `ice`. */
export function separatedFromMention(text: string): string {
  return /^[^\s,!?:;)\u0080-\uffff]/.test(text) ? WORD_JOINER + text : text;
}

/** GitHub reads no mention right after a word or inside an address. */
export function needsSpaceBeforeMention(text: string): boolean {
  return /[a-z\d]_?$/i.test(text.slice(-2)) || endsInAddress(text);
}

/** `a@b` is an address, not a mention. The word must not be a character reference such as `&lt`. */
function followsWord(body: string, index: number): boolean {
  let start = index;
  while (start > 0 && /[a-z\d#]/i.test(body[start - 1]!)) start -= 1;
  return start < index && body[index - 1] !== '#' && body[start - 1] !== '&';
}

/** Web addresses and Markdown link destinations. */
function linkRanges(body: string): TextRange[] {
  return [...body.matchAll(/\]\(<[^<>\r\n]*>|(?:https?:\/\/|www\.|\]\()(?:[^\s<()]|\([^\s<()]*\))*/gi)]
    .map(match => [match.index, match.index + match[0].length] as const);
}

/**
 * Code that is certain to be code. Whatever could make GitHub pair the backticks differently (HTML,
 * math, a span across lines) makes the rest of the paragraph text; whatever could make it place a fence
 * differently ends the search.
 */
function codeRanges(body: string): TextRange[] {
  const ranges: TextRange[] = [];
  let fence: Fence | undefined;
  let certain = true;
  let html = false;
  for (const match of body.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
    const line = match[1]!;
    const offset = match.index;
    if (fence) {
      if (fence.closing.test(line)) fence = undefined;
      else if (fence.uncertain?.test(line)) return ranges;
      else ranges.push([offset, offset + line.length]);
      continue;
    }
    if (/^[ \t]*$/.test(line)) {
      certain = true;
      html = false;
      continue;
    }
    const opening = html ? undefined : openingFence(line);
    if (opening) {
      fence = opening;
      certain = true;
      continue;
    }
    // These may run past a blank line, or hold a fence that is none.
    if (/`{3}|~{3}|\$\$|<(?:[!?]|pre|script|style|textarea)/i.test(line)) return ranges;
    html ||= /<[a-z/]/i.test(line) && /^(?:[^a-z`<]*<|[\s>\d.)*+-]*\[\^)/i.test(line);
    const spans = certain && !html ? lineCodeSpans(line) : undefined;
    if (!spans) certain = false;
    else for (const [start, end] of spans) ranges.push([offset + start, offset + end]);
  }
  return ranges;
}

interface Fence {
  readonly closing: RegExp;
  /** The fence may have ended here, depending on the list around it. */
  readonly uncertain?: RegExp;
}

function openingFence(line: string): Fence | undefined {
  const opening = /^( {0,3})(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line);
  if (!opening) return undefined;
  const indent = opening[1]!.length;
  const marker = (opening[2] ?? opening[3])!;
  const run = `${marker[0]}{${marker.length},}[ \\t]*$`;
  if (indent === 0) return { closing: new RegExp(`^ {0,3}${run}`) };
  return {
    closing: new RegExp(`^ {${indent}}${run}`),
    uncertain: new RegExp(`^[ \\t]*${run}|^(?! {${indent}}|\\t|[ \\t]*$)`),
  };
}

/** Code spans of one line; undefined when they are not certain. */
function lineCodeSpans(line: string): TextRange[] | undefined {
  // A table splits its cells before it looks for code, so each cell has to pair its own backticks.
  const whole = codeSpans(line);
  if (!whole) return undefined;
  const spans: TextRange[] = [];
  let offset = 0;
  for (const cell of line.split('|')) {
    const inCell = codeSpans(cell);
    if (!inCell) return [];
    for (const [start, end] of inCell) spans.push([offset + start, offset + end]);
    offset += cell.length + 1;
  }
  return spans;
}

function codeSpans(text: string): TextRange[] | undefined {
  const spans: TextRange[] = [];
  let cursor = 0;
  let opening: RegExpExecArray | undefined;
  for (const run of text.matchAll(/`+/g)) {
    if (!opening) {
      const before = text.slice(cursor, run.index);
      // An address or an escape swallows the backtick after it.
      if (canHideBacktick(before) || before.endsWith('\\') || endsInAddress(before)) return undefined;
      opening = run;
    } else if (run[0].length === opening[0].length) {
      cursor = run.index + run[0].length;
      spans.push([opening.index, cursor]);
      opening = undefined;
    }
  }
  return opening || canHideBacktick(text.slice(cursor)) ? undefined : spans;
}

/** HTML, math, a footnote, or a link whose destination or label is still open. */
function canHideBacktick(text: string): boolean {
  return /\$|\[\^|<(?![\s=\d]|$)|\]\((?![^\s`()<>\\]*\))|\]\[(?![^\]\\]*\])/.test(text);
}

/** The last word is a web address, which takes in whatever follows; only ASCII white space ends one. */
function endsInAddress(text: string): boolean {
  const start = Math.max(...[' ', '\t', '\r', '\n'].map(space => text.lastIndexOf(space)));
  return Math.max(text.lastIndexOf('//'), text.lastIndexOf('www.')) > start;
}
