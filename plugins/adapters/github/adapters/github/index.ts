import { GithubAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/github/index.ts` → defineAdapter.
 * Implementation lives under `src/` (endpoint / webhook / oauth / protocol).
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type GithubEndpointConfig,
} from '../../src/protocol.js';

export { GithubEndpoint } from '../../src/endpoint.js';
export type { GithubEndpointOptions } from '../../src/endpoint.js';


export default defineAdapter<GithubEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // Issue/PR 评论本身就是 GitHub Flavored Markdown：markdown 段原样发送（ADR 0064 F2）；
  // 媒体以 markdown 图片链接消费远程 URL；无交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['share', 'card', 'forward', 'face', 'dice', 'rps', 'qrcode', 'tts'],
          outboundMedia: ['url'],
          interactive: 'text',
          markdown: 'native',
        },
      },
      delivery: { send: true, spool: true },
    },
  },
  createAdapter: context => new GithubAdapter(context),
});
