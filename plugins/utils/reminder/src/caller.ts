import { resolveLocale, type Locale } from 'zhin.js/i18n';
import { reminderMessages as t } from './i18n.js';
import { createDeliveryTarget, type SendContent } from 'zhin.js';
import type { CommandMessage } from '@zhin.js/command';
import { ReminderInputError, type ReminderActor } from './service.js';
import { reminderText } from './literal.js';

export function reminderActor(input: CommandMessage | undefined, locale: Locale = resolveLocale(input?.locale)): ReminderActor {
  if (!input?.sender?.id) throw new ReminderInputError(t(locale)('actorRequired'));
  const name = input.sender.name?.trim();
  return { senderId: input.sender.id, ...(name ? { senderName: name } : {}), target: createDeliveryTarget(input), locale };
}

export async function replyReminder(operation: () => Promise<string>): Promise<string> {
  try { return await operation(); }
  catch (error) { if (error instanceof ReminderInputError) return error.message; throw error; }
}

/** {@link replyReminder} for a chat command: the reply carries reminder text, so it is sent literal. */
export async function replyReminderCommand(operation: () => Promise<string>): Promise<SendContent> {
  return reminderText(await replyReminder(operation));
}
