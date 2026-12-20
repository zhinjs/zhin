import { WecomAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/wecom/index.ts` → defineAdapter.
 * Implementation lives under `src/` (endpoint / webhook / protocol).
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type WecomEndpointConfig,
} from '../../src/protocol.js';

export { WecomEndpoint } from '../../src/endpoint.js';
export type { WecomEndpointOptions, WecomFetch } from '../../src/endpoint.js';

export default defineAdapter<WecomEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // image 段全部经 /cgi-bin/media/upload 物化为 media_id（url 下载后上传、
  // base64/path 直接上传、file 引用直用 media_id）；无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['audio', 'video', 'file', 'share', 'card', 'forward', 'face', 'dice', 'rps', 'qrcode', 'tts'],
          outboundMedia: ['upload'],
          interactive: 'text',
        },
        recall: {},
      },
      actions: {
        recall: { scopes: ['private', 'group'] },
      },
      delivery: { send: true, proactive: true, spool: true },
    },
  },
  createAdapter: context => new WecomAdapter(context),
});
