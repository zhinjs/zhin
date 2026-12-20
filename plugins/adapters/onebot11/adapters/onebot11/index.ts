/**
 * Convention entry: discover `adapters/onebot11/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { Onebot11Adapter } from '../../src/adapter.js';
import {
  type OneBot11EndpointConfig,
} from '../../src/protocol.js';

export { OneBot11WsEndpoint } from '../../src/ws-endpoint.js';
export type { OneBot11WsEndpointOptions } from '../../src/ws-endpoint.js';
export { OneBot11WssEndpoint } from '../../src/wss-endpoint.js';
export type { OneBot11WssEndpointOptions } from '../../src/wss-endpoint.js';
export type { OneBot11WsSocket, OneBot11WsCreateOptions } from '../../src/ws-types.js';

export default defineAdapter<OneBot11EndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 在协议端（NapCat、Lagrange 等）里登录，Zhin 只连接（ADR 0058 §9）。
  login: { mode: 'external' },
  // OneBot file 参数原生消费 url / base64:// 媒体；无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['file', 'card', 'link', 'qrcode', 'tts', 'forward'],
          outboundMedia: ['url', 'base64'],
          interactive: 'text',
        },
        quote: true,
        // ADR 0067 D8：入站文本段只来自消息数组里的 text 段（或剥掉 CQ 码的字符串），引用是 reply 段 / replyTo，
        // 合并转发、卡片（json / xml）、@、表情、媒体都保留为非文本段，私聊原文证据可信。
        inboundTextAuthoredBySender: true,
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group'] },
        quoteReply: { scopes: ['private', 'group'] },
      },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：群消息带 sender.role，归一为 sender.platform.standing。
    // ADR 0056 §1：发言者与机器人自身的群内地位（get_group_member_info self，供 bot:* permit）。
    group: { scene: { platformStanding: { standing: true }, selfStanding: { standing: true } } },
  },
  createAdapter: context => new Onebot11Adapter(context),
});
