import { untrustedContent, type SendContent } from 'zhin.js';

const REMINDER_TEXT_TRUST = Object.freeze({ source: 'reminder:text' });

/**
 * Reminder text is written by the user (or a Console administrator). Plain strings are template-compiled
 * on the way out (`${process…}`, `${os…}` would be expanded), so every message that carries it is sent
 * literal.
 */
export function reminderText(text: string): SendContent {
  return untrustedContent(text, REMINDER_TEXT_TRUST);
}

/** A due reminder; `mention` is the creator to @ in a shared conversation. */
export function reminderNotification(text: string, mention: string | undefined): SendContent {
  return mention === undefined ? reminderText(text) : untrustedContent([
    { type: 'mention', data: { target: mention } },
    { type: 'text', data: { text: ` ${text}` } },
  ], REMINDER_TEXT_TRUST);
}
