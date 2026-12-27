import { defineCommand } from 'zhin.js/command';
import { reminderServiceToken } from '../../../src/runtime.js';
import { reminderActor } from '../../../src/caller.js';
import { ReminderInputError } from '../../../src/service.js';
import { reminderText } from '../../../src/literal.js';
import { buildInteractiveReminderList } from '../../../src/list-card.js';

export default defineCommand({
  alias: ['我的提醒'],
  preferredAliasI18n: { 'zh-CN': '我的提醒' },
  description: '查看本人在当前会话的提醒', descriptionI18n: { en: "List your reminders in this conversation" },
  async execute({ input, use, locale }) {
    try {
      const service = use(reminderServiceToken);
      const actor = reminderActor(input, locale);
      const tasks = await service.list(actor);
      return buildInteractiveReminderList(tasks, actor, service, locale);
    } catch (error) {
      if (error instanceof ReminderInputError) return reminderText(error.message);
      throw error;
    }
  },
});
