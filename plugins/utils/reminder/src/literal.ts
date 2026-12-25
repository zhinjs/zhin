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

export interface ReminderMention {
  readonly target: string;
  readonly name?: string;
}

/** A due reminder; `mention` is the creator to @ in a shared conversation. */
export function reminderNotification(text: string, mention: ReminderMention | undefined): SendContent {
  return mention === undefined ? reminderText(text) : untrustedContent([
    { type: 'mention', data: { ...mention } },
    { type: 'text', data: { text: ` ${text}` } },
  ], REMINDER_TEXT_TRUST);
}
