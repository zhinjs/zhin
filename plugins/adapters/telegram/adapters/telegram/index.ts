/**
 * Convention entry: discover `adapters/telegram/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { TelegramAdapter } from '../../src/adapter.js';
import {
  type TelegramEndpointConfig,
} from '../../src/protocol.js';
import { TELEGRAM_REACTIONS } from '../../src/reaction.js';

export { TelegramEndpoint } from '../../src/endpoint.js';
export type { TelegramEndpointOptions, TelegramFetch } from '../../src/endpoint.js';

export default defineAdapter<TelegramEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // 媒体 url / file_id 直发，base64 / 本地路径经 multipart attach:// 上传物化；
  // inline keyboard 原生按钮承载交互段。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['forward', 'face', 'dice', 'rps', 'card', 'link', 'qrcode', 'tts'],
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          // Telegram: an inline keyboard holds at most 100 buttons; core lists the rest as numbered text (#1250).
          interactiveLimits: { maxButtons: 100 },
          markdown: 'native',
        },
        quote: true,
        // ADR 0067 D8：文本段只取 text / caption；回复带 replyTo，转发、inline bot 结果、跨会话引用带 forwarded 标记，
        // 媒体、贴纸、按钮回调都是非文本段。
        inboundTextAuthoredBySender: true,
        recall: { timeLimitSeconds: 172800 },
        reaction: { emojis: [...TELEGRAM_REACTIONS] },
      },
      actions: {
        recall: {
          scopes: ['private', 'group', 'channel'],
          params: { timeLimitSeconds: 172800 },
        },
        // A Bot sets at most one reaction per message, from Telegram's fixed list.
        reaction: {
          scopes: ['private', 'group', 'channel'],
          params: { emojis: [...TELEGRAM_REACTIONS], own: true, others: true, cancellable: true },
        },
        quoteReply: { scopes: ['private', 'group', 'channel'] },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '👀' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0064 §5：仅私聊以草稿消息流式回复（端点 supports 只接受私聊）。
    private: { messaging: { streaming: { mode: 'draft' } } },
    // ADR 0056 §1：群消息经 getChatMember 上报 creator / administrator / member，管理员 can_* 权限进 permissions。
    // 机器人自身：getChatMember(bot) → selfStanding（bot:admin、bot-permission:restrict_members 等）。
    group: { scene: { platformStanding: { standing: true, permissions: true }, selfStanding: { standing: true, permissions: true } } },
  },
  createAdapter: context => new TelegramAdapter(context),
});
