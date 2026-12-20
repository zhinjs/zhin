import { LarkAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/lark/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type LarkEndpointConfig,
} from '../../src/protocol.js';
import { LARK_REACTIONS } from '../../src/reaction.js';

export { LarkEndpoint } from '../../src/endpoint.js';
export type { LarkEndpointOptions, LarkFetch } from '../../src/endpoint.js';

export default defineAdapter<LarkEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // image 段 canonical MediaRef 经 /im/v1/images 物化为 image_key
  // （base64 解码 / path 读盘 / url 下载后上传，kind=file 平台引用直通）；
  // canonical Markdown 由 endpoint codec 转为 lark_md 消息卡片；
  // 卡片交互未接入出站通道，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['share', 'forward', 'face', 'dice', 'rps', 'link', 'qrcode', 'tts'],
          outboundMedia: ['url', 'upload'],
          interactive: 'native',
          markdown: 'native',
        },
        quote: true,
        recall: {},
        reaction: { emojis: [...LARK_REACTIONS] },
        // ADR 0064 §5：端点以流式卡片承载回复（配置 streaming: false 时关闭，装配期告警提示不一致）。
        streaming: { mode: 'card' },
      },
      actions: {
        recall: { scopes: ['private', 'group', 'channel'] },
        reaction: { scopes: ['private', 'group'], params: { emojis: [...LARK_REACTIONS], own: true, others: true, cancellable: true } },
        quoteReply: { scopes: ['private', 'group', 'channel'] },
      },
      // 活动反馈：能回应的会话里先贴这个平台认得的表情（默认的 ⏳ 平台不收），其余照旧发状态文字。
      feedback: { mode: 'status-message', emoji: '🤔' },
      delivery: { send: true, proactive: true, spool: true },
    },
    // ADR 0056 §1：群消息按 chat.get 的群主 / 群管理员归一 standing。
    // 机器人自身：chat.get 的群主 / bot_manager_id_list（bot:admin）。
    group: { scene: { platformStanding: { standing: true }, selfStanding: { standing: true } } },
  },
  createAdapter: context => new LarkAdapter(context),
});
