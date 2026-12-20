/**
 * Convention entry: discover `adapters/slack/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import { SlackAdapter } from '../../src/adapter.js';
import {
  type SlackEndpointConfig,
} from '../../src/protocol.js';

export { SlackEndpoint } from '../../src/endpoint.js';
export type { SlackEndpointOptions, SlackSocketLike, SlackWebClientLike } from '../../src/endpoint.js';

export default defineAdapter<SlackEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // 媒体段（canonical MediaRef）：kind=url 直发（image 走 attachment image_url，
  // 其余拉取后上传）；kind=base64 解码后经 files.uploadV2 上传；kind=path 读盘上传；
  // kind=file 无 Slack 对应物，丢弃留痕。Block Kit 原生按钮承载交互段。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['forward', 'face', 'dice', 'rps', 'card', 'qrcode', 'tts'],
          outboundMedia: ['url', 'upload', 'path'],
          interactive: 'native',
          // Slack: an actions block holds at most 25 elements; core lists the rest as numbered text (#1250).
          interactiveLimits: { maxButtons: 25 },
          markdown: 'native',
        },
        recall: {},
        edit: true,
        reaction: {},
        // ADR 0064 §5：端点原生流式回复。
        streaming: { mode: 'native' },
      },
      actions: {
        recall: { scopes: ['private', 'group', 'channel'] },
        reaction: {
          scopes: ['private', 'group', 'channel'],
          params: { cancellable: true },
        },
      },
      delivery: { send: true, proactive: true, spool: true },
    },
  },
  createAdapter: context => new SlackAdapter(context),
});
