import { defineCommand } from 'zhin.js/command';
import { contentHubRuntimeToken } from '../../../src/runtime.js';
import { hubReply } from '../../../src/replies.js';

export default defineCommand({
  description: '最近 10 条发布与出片事件',
  descriptionI18n: { en: 'The latest 10 publishing and production events' },
  alias: ['内容 事件', '内容事件'],
  preferredAliasI18n: { 'zh-CN': '内容 事件' },
  permit: ['owner'],
  async execute({ use }) {
    const { hub } = use(contentHubRuntimeToken);
    return hubReply(async () => {
      const events = await hub.recentEvents(10);
      if (!events.length) return '还没有收到任何事件';
      return events.map((event, index) => `${index + 1}. ${hub.describeEvent(event)}`).join('\n\n');
    });
  },
});
