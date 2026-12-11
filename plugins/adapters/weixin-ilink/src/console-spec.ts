/**
 * 微信 iLink Console 页面元数据（浏览器与服务端共享；不要在这里 import 服务端代码）。
 */
import type { AdapterConsoleField } from 'zhin.js/adapter';

export const weixinIlinkConsoleSpec = {
  adapterKey: 'weixin-ilink',
  adapterDisplayName: '微信 iLink',
  fields: [
    {
      key: 'botToken',
      env: true,
      label: 'iLink Bot Token',
      labelI18n: { en: 'iLink Bot Token' },
      group: '企业应用凭证',
      groupI18n: { en: 'Enterprise App Credentials' },
      placeholder: '扫码授权获取的 iLink Bot Token',
      placeholderI18n: { en: 'iLink bot token obtained via QR auth' },
      description: '微信 iLink 机器人凭证（也可通过命令扫码自动写入）',
      descriptionI18n: { en: 'iLink bot token' },
    },
    {
      key: 'logLevel',
      label: '协议日志级别',
      labelI18n: { en: 'Protocol Log Level' },
      group: '连接与调试',
      groupI18n: { en: 'Connection & Diagnostics' },
      placeholder: 'warn',
      description: '微信 iLink 协议日志输出级别（默认 warn）',
      descriptionI18n: { en: 'Weixin iLink protocol log level (default warn)' },
      options: [
        { value: 'off', label: '关闭 (off)', labelI18n: { en: 'Off (off)' } },
        { value: 'error', label: '错误 (error)', labelI18n: { en: 'Error (error)' } },
        { value: 'warn', label: '警告 (warn，默认)', labelI18n: { en: 'Warn (warn, default)' } },
        { value: 'info', label: '信息 (info)', labelI18n: { en: 'Info (info)' } },
        { value: 'debug', label: '调试 (debug)', labelI18n: { en: 'Debug (debug)' } },
      ],
    },
  ] as readonly AdapterConsoleField[],
  docsUrl: 'https://zhin.js.org/adapters/weixin-ilink',
  readPermission: 'weixin-ilink:read',
  writePermission: 'weixin-ilink:write',
} as const;
