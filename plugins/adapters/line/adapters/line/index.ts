import { LineAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/line/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type LineEndpointConfig,
} from '../../src/protocol.js';

export { LineEndpoint } from '../../src/endpoint.js';
export type { LineEndpointOptions, LineFetch } from '../../src/endpoint.js';

export default defineAdapter<LineEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // LINE Messaging API 媒体消息仅消费远程 URL；无按钮交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['mention', 'file', 'share', 'card', 'forward', 'face', 'dice', 'rps', 'link', 'qrcode', 'tts'],
          outboundMedia: ['url'],
          interactive: 'text',
        },
      },
      delivery: { send: true, spool: true },
    },
  },
  createAdapter: context => new LineAdapter(context),
});
