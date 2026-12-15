import { createDeliveryTarget } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { contentHubRuntimeToken } from '../../../../src/runtime.js';
import { ContentHubInputError, parseLevels } from '../../../../src/hub.js';
import { hubReply, levelsText } from '../../../../src/replies.js';

export default defineCommand({
  description: '在当前会话接收内容通知；级别可选 紧急 / 普通 / 安静 / 全部，默认紧急和普通',
  descriptionI18n: { en: 'Receive content notifications in this conversation (levels: urgent / normal / quiet / all; default urgent and normal)' },
  alias: ['内容 订阅', '内容订阅'],
  preferredAliasI18n: { 'zh-CN': '内容 订阅' },
  permit: ['owner'],
  params: { levels: { type: 'string', default: '', suggestions: ['全部', '紧急'] } },
  async execute({ use, input, params, args }) {
    const { hub } = use(contentHubRuntimeToken);
    return hubReply(async () => {
      if (!input?.sender?.id) throw new ContentHubInputError('只能在聊天里订阅');
      const levels = parseLevels([String(params.levels ?? ''), ...args].join(' '));
      if (!levels.length) throw new ContentHubInputError('至少选一个级别');
      await hub.subscribe(createDeliveryTarget(input), levels, input.sender.id);
      return `这个会话会收到${levelsText(levels)}级别的内容通知`;
    });
  },
});
