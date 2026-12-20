/**
 * Convention entry: discover `adapters/milky/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { QQ_FACE_REACTION_IDS, QQ_FACE_REACTIONS } from '@zhin.js/adapter-onebot-events';
import { MilkyAdapter } from '../../src/adapter.js';
import {
  type MilkyEndpointConfig,
} from '../../src/protocol.js';

export {
  MilkySseEndpoint,
  MilkyWebhookEndpoint,
  MilkyWssEndpoint,
  MilkyWsEndpoint,
} from '../../src/endpoint.js';
export type {
  CreateMilkySseStream,
  MilkySseEndpointOptions,
  MilkyWebhookEndpointOptions,
  MilkyWssEndpointOptions,
  MilkyWsEndpointOptions,
  MilkyWsCreateOptions,
  MilkyWsSocket,
} from '../../src/endpoint.js';

export default defineAdapter<MilkyEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 在协议端（NapCat、Lagrange 等）里登录，Zhin 只连接（ADR 0058 §9）。
  login: { mode: 'external' },
  // Milky 协议资源 uri 消费 http(s):// 与 base64:// 形式；无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['share', 'card', 'link', 'qrcode', 'tts', 'dice', 'rps'],
          outboundMedia: ['url', 'base64'],
          interactive: 'text',
          // 群消息表情回应（`send_group_message_reaction`），值是 QQ 表情 id。
          reaction: { scopes: ['group'], values: QQ_FACE_REACTIONS },
        },
        quote: true,
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group'] },
        quoteReply: { scopes: ['private', 'group'] },
        reaction: {
          scopes: ['group'],
          params: { emojis: [...QQ_FACE_REACTION_IDS], own: true, others: true, cancellable: true },
        },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '269' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：群消息 group_member.role → sender.platform.standing。
    // ADR 0056 §1：发言者与机器人自身的群内地位（get_group_member_info self，供 bot:* permit）。
    group: {
      scene: { platformStanding: { standing: true }, selfStanding: { standing: true } },
      messaging: { reaction: { emojis: [...QQ_FACE_REACTION_IDS] } },
    },
  },
  createAdapter: context => new MilkyAdapter(context),
});
