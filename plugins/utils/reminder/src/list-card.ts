import { Fragment, jsx, type JSXElement } from 'zhin.js/jsx';
import { createDeliveryTarget, type SendContent } from 'zhin.js';
import type { CommandMessage } from '@zhin.js/command';
import { resolveLocale, type Locale } from 'zhin.js/i18n';
import { reminderMessages as t } from './i18n.js';
import { reminderText } from './literal.js';
import { formatReminderLocalTime } from './natural-time.js';
import { reminderActor, replyReminderCommand } from './caller.js';
import type { ReminderActor, ReminderService, ReminderTask } from './service.js';
import { numberedReminderList } from './task-ref.js';

export const MAX_INTERACTIVE_REMINDERS = 3;
export const SNOOZE_10M_MS = 10 * 60_000;

function isSameReminderOwner(clickMsg: CommandMessage | undefined, owner: ReminderActor): boolean {
  if (!clickMsg?.sender?.id || clickMsg.sender.id !== owner.senderId) return false;
  try {
    const clickedTarget = createDeliveryTarget(clickMsg);
    return JSON.stringify(clickedTarget) === JSON.stringify(createDeliveryTarget({ conversation: owner.target }));
  } catch {
    return false;
  }
}

/**
 * Builds the `remind list` reply. When active reminders exist, appends interactive
 * one-tap buttons (Snooze 10m / Cancel) for the top active items while keeping the
 * full plain-text list intact for platforms without button support.
 */
export function buildInteractiveReminderList(
  tasks: readonly ReminderTask[],
  owner: ReminderActor,
  service: ReminderService,
  locale: Locale,
): SendContent {
  if (tasks.length === 0) return reminderText(t(locale)('empty'));
  const text = numberedReminderList(tasks, task => service.summary(task, locale));
  const active = tasks
    .map((task, index) => ({ task, number: index + 1 }))
    .filter(({ task }) => task.status === 'pending' || task.status === 'unknown');

  if (active.length === 0) return reminderText(text);

  const tr = t(locale);
  const buttons: JSXElement[] = [];
  for (const { task, number } of active.slice(0, MAX_INTERACTIVE_REMINDERS)) {
    const prefix = tasks.length > 1 ? `#${number} ` : '';
    if (task.status === 'pending') {
      buttons.push(
        jsx('button', {
          label: tr('snooze10mBtn', { prefix }),
          style: 'secondary',
          onClick: async (clickMsg: CommandMessage): Promise<SendContent> => {
            const clickLocale = resolveLocale(clickMsg?.locale ?? locale);
            if (!isSameReminderOwner(clickMsg, owner)) {
              return reminderText(t(clickLocale)('notOwner'));
            }
            return replyReminderCommand(async () => {
              const clickActor = reminderActor(clickMsg, clickLocale);
              const updated = await service.snooze(clickActor, task.id, SNOOZE_10M_MS);
              if (!updated) return t(clickLocale)('cannotSnooze');
              return t(clickLocale)('snoozed', {
                minutes: 10,
                time: formatReminderLocalTime(updated.nextRunAt, service.timezone),
                timezone: service.timezone,
              });
            });
          },
        }),
      );
    }
    buttons.push(
      jsx('button', {
        label: tr('cancelBtn', { prefix }),
        style: 'danger',
        onClick: async (clickMsg: CommandMessage): Promise<SendContent> => {
          const clickLocale = resolveLocale(clickMsg?.locale ?? locale);
          if (!isSameReminderOwner(clickMsg, owner)) {
            return reminderText(t(clickLocale)('notOwner'));
          }
          return replyReminderCommand(async () => {
            const clickActor = reminderActor(clickMsg, clickLocale);
            return await service.cancel(clickActor, task.id)
              ? t(clickLocale)('cancelled')
              : t(clickLocale)('notFound');
          });
        },
      }),
    );
  }

  return [
    reminderText(text),
    jsx(Fragment, { children: buttons }),
  ];
}
