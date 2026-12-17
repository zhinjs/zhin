/**
 * Convention entry: discover `adapters/qq/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { QqAdapter } from '../../src/adapter.js';
import {
  type QqEndpointConfig,
} from '../../src/protocol.js';
import { QQ_GUILD_REACTIONS } from '../../src/reaction.js';

const QQ_GUILD_REACTION_IDS = QQ_GUILD_REACTIONS.map((item) => item.value);

export {
  QqHttpEndpoint,
  QqWebsocketEndpoint,
} from '../../src/endpoint.js';
export type {
  QqBotTransport,
  QqEndpointOptions,
  QqHttpBotTransport,
  QqHttpEndpointOptions,
} from '../../src/endpoint.js';

export default defineAdapter<QqEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  operations: ['recall', 'reaction'],
  // 媒体 url 直发，base64/path 由 SDK formatMediaData 物化走 /files 上传；
  // markdown/keyboard 原生按钮承载交互段。
  profile: {
    default: {
      messaging: {
        segments: {
          supported: ['text', 'mention', 'image', 'audio', 'video', 'file', 'reply', 'markdown', 'keyboard', 'card', 'share'],
          markdown: 'native',
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          // QQ 消息按钮最多 5 行 × 5 个；超出的选项由 core 改成序号文本（#1250）。
          interactiveLimits: { maxButtons: 25 },
          model: {
            share: {
              fields: ['description', 'image'],
              scopes: ['private', 'group'],
              hint: 'QQ 群聊和单聊把 title、description、url、image 都填写完整的 share 发成图文卡片（msg_type=8，type=tuwen）。url 和 image 必须是 https；title 1-50 个字符，description 1-200 个字符。缺任一字段或带音频/音乐平台时不会发送。频道不支持。',
            },
          },
        },
        mention: { user: true },
        quote: true,
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group', 'channel'] },
        // 表情表态只有频道消息有（群聊、单聊机器人没有接口）。
        reaction: { scopes: ['channel'], params: { emojis: QQ_GUILD_REACTION_IDS, own: true, others: true, cancellable: true } },
        quoteReply: { scopes: ['private', 'group', 'channel'] },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '269' },
      delivery: { send: true, requiresMessageSeq: true, spool: true },
    },
    private: {
      // ADR 0064 §5：仅单聊（C2C）原生流式回复。
      messaging: { streaming: { mode: 'native' } },
      delivery: { passiveWindow: { seconds: 3600, maxMessages: 4 } },
    },
    group: {
      messaging: { mention: { all: true } },
      prompt: {
        text: '群聊 @全体成员使用 mention target "all"（发送为 <qqbot-at-everyone />）。机器人必须是该群管理员，且每个群每个自然日只能发送 1 次。图文卡片只用于群聊和单聊。',
      },
      delivery: { passiveWindow: { seconds: 300, maxMessages: 5 } },
      // ADR 0056 §1：机器人自身群内角色（getBotState.member_role），供 bot:* permit。
      scene: { selfStanding: { standing: true } },
    },
    channel: {
      messaging: {
        mention: { all: true },
        // segments 整段覆盖 default。频道没有图文卡片，不能继承 card/share。
        segments: {
          supported: ['text', 'mention', 'image', 'audio', 'video', 'file', 'reply', 'markdown', 'keyboard'],
          markdown: 'native',
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          // QQ 消息按钮最多 5 行 × 5 个；超出的选项由 core 改成序号文本（#1250）。
          interactiveLimits: { maxButtons: 25 },
          reaction: { scopes: ['channel'], values: QQ_GUILD_REACTIONS },
        },
        reaction: { emojis: QQ_GUILD_REACTION_IDS },
      },
      prompt: {
        text: '文字子频道 @全体成员使用 mention target "all"（发送为 <qqbot-at-everyone />），机器人需要拥有发送 @全体成员的权限。图文卡片不能发到频道。',
      },
      delivery: { passiveWindow: { seconds: 300, maxMessages: 5 } },
      // ADR 0056 §1：频道消息的 member.roles → standing（频道主 / 超级管理员）+ 原始身份组 roles。
      scene: { platformStanding: { standing: true, roles: true }, selfStanding: { standing: true, roles: true } },
    },
  },
  createAdapter: context => new QqAdapter(context),
});
