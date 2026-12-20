import { WeixinIlinkAdapter } from '../../src/adapter.js';
/**
 * Convention entry: discover `adapters/weixin-ilink/index.ts` → defineAdapter.
 */
import { hasResource } from 'zhin.js';
import { loginAssistToken } from '@zhin.js/core/runtime';
import { defineAdapter } from 'zhin.js/adapter';
import {
  type WeixinIlinkEndpointConfig,
} from '../../src/protocol.js';

export { WeixinIlinkEndpoint } from '../../src/endpoint.js';
export type {
  WeixinIlinkEndpointOptions,
  WeixinIlinkGetUpdates,
  WeixinIlinkNotifyStart,
  WeixinIlinkNotifyStop,
  WeixinIlinkSendText,
} from '../../src/endpoint.js';

export default defineAdapter<WeixinIlinkEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // 所有媒体（url 下载 / base64 落盘 / 本地 path）统一物化后走 CDN 上传（sendWeixinMediaFile），
  // 无直发面；微信无卡片交互面，交互段降级纯文本。
  profile: {
    default: {
      messaging: {
        segments: {
          // No platform form: Core sends the closest supported form instead (cover + text, file, link text).
          unsupported: ['mention', 'share', 'card', 'forward', 'face', 'dice', 'rps', 'link', 'qrcode', 'tts'],
          outboundMedia: ['upload'],
          interactive: 'text',
        },
      },
      feedback: { mode: 'typing' },
      delivery: { send: true, spool: true },
    },
  },
  login: {
    mode: 'interactive',
    challenges: ['qrcode'],
    refreshQr: true,
    relogin: true,
  },
  createAdapter: (context) => new WeixinIlinkAdapter({
    loginAssist: hasResource(context, loginAssistToken) ? context.use(loginAssistToken) : undefined,
  }),
});
