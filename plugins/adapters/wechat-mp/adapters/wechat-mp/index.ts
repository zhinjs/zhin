import { WeChatMpAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/wechat-mp/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type WeChatMpEndpointConfig,
} from '../../src/protocol.js';

export { WeChatMpEndpoint } from '../../src/endpoint.js';
export type { WeChatMpEndpointOptions } from '../../src/endpoint.js';
export type { WeChatMpFetch } from '../../src/client.js';

export default defineAdapter<WeChatMpEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // 客服消息媒体统一经 /cgi-bin/media/upload 物化为 media_id（url 下载后上传，
  // kind=file 的 MediaRef 视为既有 media_id 直传）；公众号无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['mention', 'file', 'share', 'card', 'forward', 'face', 'dice', 'rps', 'link', 'qrcode', 'tts'],
          outboundMedia: ['upload'],
          interactive: 'text',
        },
      },
      delivery: {
        send: true,
        spool: true,
        passiveWindow: { seconds: 172800 },
      },
    },
  },
  createAdapter: context => new WeChatMpAdapter(context),
});
