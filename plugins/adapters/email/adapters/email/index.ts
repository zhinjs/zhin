import { EmailAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/email/index.ts` → defineAdapter.
 */
import { defineAdapter } from 'zhin.js/adapter';
import {
  type EmailEndpointConfig,
} from '../../src/protocol.js';

export { EmailEndpoint } from '../../src/endpoint.js';
export type { EmailEndpointOptions } from '../../src/endpoint.js';
export type {
  EmailImapFetchMessage,
  EmailImapTransport,
  EmailSmtpTransport,
} from '../../src/transport.js';

export default defineAdapter<EmailEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 令牌 / 密钥类账号：凭据写在配置里，Zhin 不发起交互登录（ADR 0058 §9）。
  login: { mode: 'credential' },
  // image/audio/video/file 段映射为邮件附件：canonical MediaRef kind=url/path
  // 作 nodemailer attachment.path（URL 由 nodemailer 拉流、path 读盘），
  // kind=base64 直发（content + encoding）；kind=file 无邮件对应概念，投递前拒绝。
  // 邮件无 Bot 点击回调；验收须按能力判为不适用，Endpoint 直接调用拒绝交互。
  profile: {
    default: {
      messaging: {
        segments: {
          html: 'direct',
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['reply', 'mention', 'forward', 'face', 'dice', 'rps', 'card', 'link', 'qrcode', 'tts'],
          outboundMedia: ['url', 'path', 'base64'],
          markdown: 'native',
          interactive: 'text',
        },
      },
      delivery: { send: true, proactive: true, spool: true },
    },
  },
  createAdapter: () => new EmailAdapter(),
});
