/**
 * Convention entry: discover `adapters/napcat/index.ts` → defineAdapter.
 */
import { QQ_FACE_REACTION_IDS, QQ_FACE_REACTIONS } from '@zhin.js/adapter-onebot-events';
import { defineAdapter } from 'zhin.js/adapter';
import { NapcatAdapter } from '../../src/adapter.js';
import type { NapCatEndpointConfig } from '../../src/protocol.js';

export {
  NapCatHttpEndpoint,
  type NapCatHttpEndpointOptions,
} from '../../src/http-endpoint.js';
export {
  NapCatWsEndpoint,
  type NapCatWsEndpointOptions,
} from '../../src/ws-endpoint.js';
export {
  NapCatWssEndpoint,
  type NapCatWssEndpointOptions,
} from '../../src/wss-endpoint.js';
export type { NapCatWsSocket, NapCatWsCreateOptions } from '../../src/ws-types.js';

export default defineAdapter<NapCatEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 在协议端（NapCat、Lagrange 等）里登录，Zhin 只连接（ADR 0058 §9）。
  login: { mode: 'external' },
  // OneBot file 参数原生消费 url / base64:// 媒体，file:// 本地路径由 NapCat 侧读盘；
  // 无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['share', 'card', 'link', 'qrcode', 'tts', 'forward'],
          outboundMedia: ['url', 'base64', 'path'],
          interactive: 'text',
          // Group reactions take QQ face ids (set_msg_emoji_like); private chats have none.
          reaction: { scopes: ['group'], values: QQ_FACE_REACTIONS },
        },
        quote: true,
        // ADR 0067 D8：入站文本段只来自消息数组里的 text 段（或剥掉 CQ 码的字符串），引用是 reply 段 / replyTo，
        // 合并转发、卡片（json / xml）、@、表情、媒体都保留为非文本段，私聊原文证据可信。
        inboundTextAuthoredBySender: true,
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group'] },
        reaction: { scopes: ['group'], params: { emojis: [...QQ_FACE_REACTION_IDS], own: true, others: true, cancellable: true } },
        quoteReply: { scopes: ['private', 'group'] },
        announce: { scopes: ['group'], requiresRole: 'admin' },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '269' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：群消息带 sender.role，归一为 sender.platform.standing。
    // ADR 0056 §1：发言者与机器人自身的群内地位（get_group_member_info self，供 bot:* permit）。
    group: {
      messaging: { reaction: { emojis: [...QQ_FACE_REACTION_IDS] } },
      scene: { platformStanding: { standing: true }, selfStanding: { standing: true } },
    },
  },
  createAdapter: context => new NapcatAdapter(context),
});
