/**
 * Convention entry: discover `adapters/discord/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { DiscordAdapter } from '../../src/adapter.js';
import {
  type DiscordEndpointConfig,
} from '../../src/protocol.js';

export {
  DiscordGatewayEndpoint,
  DiscordInteractionsEndpoint,
} from '../../src/endpoint.js';
export type {
  DiscordClientTransport,
  DiscordEndpointOptions,
  DiscordInteractionsEndpointOptions,
} from '../../src/endpoint.js';

export default defineAdapter<DiscordEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  operations: (context) => context.config.connection === 'interactions'
    ? ['recall']
    : ['recall', 'reaction'],
  // 反应（reaction）留在上面的 operations：profile 对 Adapter 静态，而 interactions 传输不能加反应。
  // 媒体 url 直发或由 AttachmentBuilder 物化本地文件上传；message components 原生按钮承载交互段。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['forward', 'face', 'dice', 'rps', 'card', 'link', 'qrcode', 'tts'],
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          // Discord: at most 5 action rows of 5 buttons per message; core lists the rest as numbered text (#1250).
          interactiveLimits: { maxButtons: 25 },
          markdown: 'native',
        },
        quote: true,
        // ADR 0067 D8：文本段只取 message.content；转发（message_reference）与回复都带 replyTo，附件为媒体段，
        // embed 标题、贴纸名只进纯文本视图（与段不一致，核心不写证据），按钮是 action 段。
        inboundTextAuthoredBySender: true,
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group', 'channel'] },
        quoteReply: { scopes: ['private', 'group', 'channel'] },
      },
      // Activity feedback prefers a reaction; the interactions transport has none, so it degrades to a status message.
      feedback: { mode: 'reaction' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：服务器频道消息上报群主 / 管理员 / 成员、身份组与权限位。
    // 机器人自身：guild.members.me 的身份组与频道权限（bot:admin、bot-permission:manage_roles 等）。
    channel: { scene: { platformStanding: { standing: true, roles: true, permissions: true }, selfStanding: { standing: true, roles: true, permissions: true } } },
  },
  createAdapter: context => new DiscordAdapter(context),
});
