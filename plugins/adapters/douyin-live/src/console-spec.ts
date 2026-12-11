/**
 * Douyin Live Console 页面元数据（浏览器与服务端共享；不要在这里 import 服务端代码）。
 */
import type { AdapterConsoleField } from 'zhin.js/adapter';

export const douyinLiveConsoleSpec = {
  adapterKey: 'douyin-live',
  adapterDisplayName: '抖音直播弹幕',
  fields: [
    {
      key: 'roomId',
      type: 'string',
      required: true,
      label: '直播间 web_rid (Room ID)',
      labelI18n: { 'zh-CN': '直播间 web_rid (Room ID)', en: 'Live Room web_rid' },
      group: '直播间与监听来源',
      groupI18n: { 'zh-CN': '直播间与监听来源', en: 'Live Room Source' },
      placeholder: 'live.douyin.com/ 后面的数字（例如 123456789012）',
      placeholderI18n: {
        'zh-CN': 'live.douyin.com/ 后面的数字（例如 123456789012）',
        en: 'Digits after live.douyin.com/ (e.g. 123456789012)',
      },
      description: '抖音直播间网页地址中的纯数字 web_rid（请只填你自己的直播间）',
      descriptionI18n: {
        'zh-CN': '抖音直播间网页地址中的纯数字 web_rid（请只填你自己的直播间）',
        en: 'Numeric web_rid from your Douyin live room URL (your own room only).',
      },
    },
    {
      key: 'cookie',
      type: 'string',
      env: true,
      secret: true,
      label: '浏览器 Cookie',
      labelI18n: { 'zh-CN': '浏览器 Cookie', en: 'Browser Cookie' },
      group: '连接鉴权与签名',
      groupI18n: { 'zh-CN': '连接鉴权与签名', en: 'Auth & Signing' },
      placeholder: '整串浏览器 Cookie（建议环境变量注入；留空则申请游客 ttwid）',
      placeholderI18n: {
        'zh-CN': '整串浏览器 Cookie（建议环境变量注入；留空则申请游客 ttwid）',
        en: 'Full browser cookie string (prefer env var; guest ttwid requested when empty)',
      },
      description: '不填时启动向平台申请游客 ttwid；注意更换 Cookie 需通过「替换账号」重建实例',
      descriptionI18n: {
        'zh-CN': '不填时启动向平台申请游客 ttwid；注意更换 Cookie 需通过「替换账号」重建实例',
        en: 'Requests guest ttwid at startup if omitted; changing cookie requires replacing the endpoint.',
      },
    },
    {
      key: 'signerUrl',
      type: 'string',
      label: '外部签名服务 (signerUrl)',
      labelI18n: { 'zh-CN': '外部签名服务 (signerUrl)', en: 'External Signer URL' },
      group: '连接鉴权与签名',
      groupI18n: { 'zh-CN': '连接鉴权与签名', en: 'Auth & Signing' },
      placeholder: 'https://signer.example.com/sign（可选）',
      placeholderI18n: { 'zh-CN': 'https://signer.example.com/sign（可选）', en: 'https://signer.example.com/sign (optional)' },
      description: '可选 HTTP(S) 签名服务，GET ?stub=<X-MS-STUB> 返回 WebSocket signature',
      descriptionI18n: {
        'zh-CN': '可选 HTTP(S) 签名服务，GET ?stub=<X-MS-STUB> 返回 WebSocket signature',
        en: 'Optional HTTP(S) service returning WebSocket signature via GET ?stub=<X-MS-STUB>.',
      },
    },
    {
      key: 'sendMode',
      type: 'string',
      label: '出站发送模式 (sendMode)',
      labelI18n: { 'zh-CN': '出站发送模式 (sendMode)', en: 'Outbound Mode (sendMode)' },
      group: '弹幕窗口与回复预留',
      groupI18n: { 'zh-CN': '弹幕窗口与回复预留', en: 'Danmaku Window & Reply Policy' },
      placeholder: 'off',
      description: '默认 off（只听不说）；当前 direct 发送尚在实验预留阶段，会返回 not_implemented',
      descriptionI18n: {
        'zh-CN': '默认 off（只听不说）；当前 direct 发送尚在实验预留阶段，会返回 not_implemented',
        en: 'Default off (listen-only); direct sending returns not_implemented in current build.',
      },
      options: [
        { value: 'off', label: '仅监听不发言 (off，推荐)', labelI18n: { 'zh-CN': '仅监听不发言 (off，推荐)', en: 'Listen-only (off, recommended)' } },
        { value: 'direct', label: '直接发送预留 (direct，未实现)', labelI18n: { 'zh-CN': '直接发送预留 (direct，未实现)', en: 'Direct (reserved, not implemented)' } },
      ],
    },
    {
      key: 'maxLength',
      type: 'number',
      label: '单条弹幕长度上限',
      labelI18n: { 'zh-CN': '单条弹幕长度上限', en: 'Max Characters per Danmaku' },
      group: '弹幕窗口与回复预留',
      groupI18n: { 'zh-CN': '弹幕窗口与回复预留', en: 'Danmaku Window & Reply Policy' },
      placeholder: '50',
      description: '单条弹幕最多字符数（10–100，默认 50，为后续 direct 发送预留）',
      descriptionI18n: {
        'zh-CN': '单条弹幕最多字符数（10–100，默认 50，为后续 direct 发送预留）',
        en: 'Max characters per danmaku (10–100, default 50, reserved for direct mode)',
      },
    },
    {
      key: 'maxChunks',
      type: 'number',
      label: '单次回复最大分片数',
      labelI18n: { 'zh-CN': '单次回复最大分片数', en: 'Max Chunks per Reply' },
      group: '弹幕窗口与回复预留',
      groupI18n: { 'zh-CN': '弹幕窗口与回复预留', en: 'Danmaku Window & Reply Policy' },
      placeholder: '2',
      description: '一次回复最多拆成几条弹幕（1–5，默认 2）',
      descriptionI18n: {
        'zh-CN': '一次回复最多拆成几条弹幕（1–5，默认 2）',
        en: 'Maximum danmaku chunks per reply (1–5, default 2)',
      },
    },
    {
      key: 'minSendIntervalSec',
      type: 'number',
      label: '最小发送间隔（秒）',
      labelI18n: { 'zh-CN': '最小发送间隔（秒）', en: 'Min Send Interval (s)' },
      group: '弹幕窗口与回复预留',
      groupI18n: { 'zh-CN': '弹幕窗口与回复预留', en: 'Danmaku Window & Reply Policy' },
      placeholder: '5',
      description: '两次回复的最小间隔（秒，最小 2，默认 5）',
      descriptionI18n: {
        'zh-CN': '两次回复的最小间隔（秒，最小 2，默认 5）',
        en: 'Minimum seconds between replies (min 2, default 5)',
      },
    },
  ] as readonly AdapterConsoleField[],
  docsUrl: 'https://zhin.js.org/adapters/douyin-live',
  readPermission: 'douyin-live:read',
  writePermission: 'douyin-live:write',
} as const;
