import { untrustedContent, type SendContent } from 'zhin.js';

const FEED_TEXT_TRUST = Object.freeze({ source: 'rss:feed-text' });

/**
 * Feed titles, items, summaries and fetch errors come from remote servers, and subscription URLs and
 * stored titles from users. Plain strings are template-compiled on the way out (`${process…}`,
 * `${os…}` would be expanded), so every message that carries such text is sent literal.
 */
export function feedText(text: string): SendContent {
  return untrustedContent(text, FEED_TEXT_TRUST);
}
