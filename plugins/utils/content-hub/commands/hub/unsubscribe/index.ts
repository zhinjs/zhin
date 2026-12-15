import { createDeliveryTarget } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { contentHubRuntimeToken } from '../../../src/runtime.js';
import { ContentHubInputError } from '../../../src/hub.js';
import { hubReply } from '../../../src/replies.js';

export default defineCommand({
  description: '这个会话不再接收内容通知',
  descriptionI18n: { en: 'Stop content notifications in this conversation' },
  alias: ['内容 取消订阅', '取消内容订阅'],
  preferredAliasI18n: { 'zh-CN': '内容 取消订阅' },
  permit: ['owner'],
  async execute({ use, input }) {
    const { hub } = use(contentHubRuntimeToken);
    return hubReply(async () => {
      if (!input) throw new ContentHubInputError('只能在聊天里取消订阅');
      return await hub.unsubscribe(createDeliveryTarget(input)) ? '已取消，这个会话不再收内容通知' : '这个会话本来就没有订阅';
    });
  },
});
