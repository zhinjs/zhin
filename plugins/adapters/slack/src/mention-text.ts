/** Invisible, no line break: keeps the text readable while Slack no longer reads it as a mention. */
const WORD_JOINER = '\u2060';
/** `<!…>`, and the bare names Slack parses on its own. */
const BROADCAST = /<\s*!|(?<![a-z\d])@(?:here|channel|everyone)(?![a-z\d])/gi;

/** Text shows channel-wide and user group mentions as written; a `mention` segment sends one. */
export function withoutSlackBroadcast(text: string): string {
  return text.replace(BROADCAST, match => match[0] + WORD_JOINER + match.slice(1));
}

/** The part of `text` after the already sent `sent`, under the same rule for the text as a whole. */
export function slackStreamDelta(sent: string, text: string): string {
  let delta = '';
  let cursor = sent.length;
  for (const match of text.matchAll(BROADCAST)) {
    if (match.index + match[0].length <= sent.length) continue;
    const at = Math.max(match.index + 1, sent.length);
    delta += text.slice(cursor, at) + WORD_JOINER;
    cursor = at;
  }
  return delta + text.slice(cursor);
}
