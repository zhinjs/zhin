/** Invisible, no line break: keeps the text readable while Lark no longer reads it as a tag. */
const WORD_JOINER = '\u2060';

/** Text is never a mention: only a `mention` segment is. */
export function literalLarkText(text: string): string {
  return text.replace(/<(?=\/?at(?![a-z\d]))/gi, `<${WORD_JOINER}`);
}

/**
 * Markdown keeps an `<at>` tag that names exactly one user. Any other form (everyone, a list, an
 * unusual spelling) needs a `mention` segment.
 */
export function withoutLarkBroadcast(markdown: string): string {
  return markdown.replace(
    /<(?=at(?![a-z\d]))(?!at {1,8}(?:id|user_id|open_id|email)=(["']?)(?!@?all\1[ />])[\w.@-]{1,128}\1 {0,8}\/?>)/gi,
    `<${WORD_JOINER}`,
  );
}

/** Target of a mention tag: never able to close the attribute or the tag. */
export function larkMentionTarget(target: unknown): string {
  return String(target ?? '').replace(/[\s"'<>&]/g, '');
}
