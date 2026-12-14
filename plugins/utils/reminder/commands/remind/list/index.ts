import { reminderMessages as t } from '../../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import { reminderServiceToken } from '../../../src/runtime.js';
import { reminderActor, replyReminderCommand } from '../../../src/caller.js';
import { numberedReminderList } from '../../../src/task-ref.js';

export default defineCommand({
  description: '查看本人在当前会话的提醒', descriptionI18n: { en: "List your reminders in this conversation" },
  async execute({ input, use, locale }) {
    return replyReminderCommand(async () => {
      const service = use(reminderServiceToken);
      const tasks = await service.list(reminderActor(input, locale));
      return tasks.length ? numberedReminderList(tasks, task => service.describe(task, locale)) : t(locale, 'empty');
    });
  },
});
