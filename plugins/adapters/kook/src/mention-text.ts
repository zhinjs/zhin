/** Invisible, no line break: keeps the text readable while KOOK no longer reads it as a tag. */
const WORD_JOINER = '\u2060';

/** Text is never a mention: only a `mention` segment is. */
export function literalKookText(text: string): string {
  return text.replace(/\((?=(?:met|rol)\))/gi, `(${WORD_JOINER}`);
}

/** KMarkdown keeps a mention of one user; everyone needs a `mention` segment. Roles stay text. */
export function withoutKookBroadcast(markdown: string): string {
  // A whole user mention is matched first, so its closing tag is not taken for an opening one.
  return markdown.replace(
    /\(met\)\d{1,32}\(met\)|\((?=(?:met|rol)\))/gi,
    match => match.length > 1 ? match : `(${WORD_JOINER}`,
  );
}
