import { defineCommand } from 'zhin.js/command';
import { contentHubRuntimeToken } from '../../../src/runtime.js';
import { hubReply } from '../../../src/replies.js';

export default defineCommand({
  description: '让 PostDeck 马上读一遍自影信箱',
  descriptionI18n: { en: 'Ask PostDeck to read the factory mailbox now' },
  alias: ['内容 刷新', '刷新信箱'],
  preferredAliasI18n: { 'zh-CN': '内容 刷新' },
  permit: ['owner'],
  async execute({ use }) {
    const { link } = use(contentHubRuntimeToken);
    return hubReply(async () => {
      const result = await link.command('mailbox.refresh');
      return result.ok ? '已让 PostDeck 刷新信箱，有新内容会通知你' : `PostDeck 没刷新成功：${result.error ?? '未知原因'}`;
    });
  },
});
