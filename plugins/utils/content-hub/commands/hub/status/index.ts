import { defineCommand } from 'zhin.js/command';
import { contentHubRuntimeToken } from '../../../src/runtime.js';
import { hubReply, statusText } from '../../../src/replies.js';

export default defineCommand({
  description: '内容中枢状态：PostDeck 是否在线、各平台登录和自动发布、通知订阅',
  descriptionI18n: { en: 'Content hub status: PostDeck link, platforms and notification subscriptions' },
  alias: ['内容 状态', '内容状态'],
  preferredAliasI18n: { 'zh-CN': '内容 状态' },
  // Platform logins, titles and failure reasons are the owner's business.
  permit: ['owner'],
  async execute({ use }) {
    const { hub, link, config } = use(contentHubRuntimeToken);
    return hubReply(() => statusText(hub, link, config.secured));
  },
});
