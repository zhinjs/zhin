/**
 * Convention entry: discover `adapters/kook/index.ts` → defineAdapter.
 * Implementation lives under `src/` (endpoint / webhook / ws / protocol).
 */
import { defineAdapter } from 'zhin.js/adapter';
import { KookAdapter } from '../../src/adapter.js';
import {
  type KookEndpointConfig,
} from '../../src/protocol.js';

export {
  KookWebhookEndpoint,
  KookWebsocketEndpoint,
} from '../../src/endpoint.js';
export type {
  KookEndpointOptions,
  KookWebhookEndpointOptions,
} from '../../src/endpoint.js';
export type { KookClientTransport } from '../../src/ws.js';

export default defineAdapter<KookEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // KOOK 图片上传后以原生卡片保留图文混排；KMarkdown 原生消费；
  // 原生卡片按钮经 return-val 事件进入 canonical action 链路。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['card', 'forward', 'dice', 'rps', 'qrcode', 'tts'],
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          markdown: 'native',
        },
        quote: true,
        recall: {},
        // Any standard emoji or a guild emoji id.
        reaction: {},
      },
      actions: {
        recall: { scopes: ['private', 'group', 'channel'] },
        reaction: { scopes: ['private', 'channel'], params: { own: true, others: true, cancellable: true } },
        quoteReply: { scopes: ['private', 'group', 'channel'] },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '👀' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：服务器频道消息按服务器主 / 管理员角色归一 standing，并上报角色与权限位。
    // 机器人自身：/v3/user/view self 的服务器角色 → 地位、角色与权限位（bot:admin、bot-permission:kick_members 等）。
    channel: { scene: { platformStanding: { standing: true, roles: true, permissions: true }, selfStanding: { standing: true, roles: true, permissions: true } } },
  },
  createAdapter: context => new KookAdapter(context),
});
