import { definePage, definePageBlueprint } from '@zhin.js/console/plugin';
import type { MusicConsoleAccount, MusicConsoleStatus } from '../../src/console.js';

export const meta = definePage({
  title: '点歌登录',
  titleI18n: { en: 'Music sign-in' },
  icon: 'Music',
  order: 58,
  requiredPermissions: ['music:read'],
  keywords: { 'zh-CN': ['点歌', '音乐', 'QQ音乐', '网易云', 'cookie', '登录'], en: ['music', 'qq music', 'netease', 'cookie', 'sign in'] },
});

const SOURCE_LABELS = {
  qq: { zh: 'QQ 音乐', en: 'QQ Music' },
  netease: { zh: '网易云音乐', en: 'NetEase Cloud Music' },
};

export default definePageBlueprint<MusicConsoleStatus>({
  title: { zh: '点歌登录', en: 'Music sign-in' },
  description: {
    zh: '登录后点歌能搜到更多歌、拿到完整播放地址；不登录也能用，只是结果少一些',
    en: 'Signing in finds more songs and full play links; music works without it, with fewer results',
  },
  stats: [
    {
      key: 'signedInCount',
      label: { zh: '已登录的平台', en: 'Platforms signed in' },
      value: 'signedInCount',
      hint: { zh: 'QQ 音乐和网易云音乐用得到登录', en: 'QQ Music and NetEase use a sign-in' },
    },
  ],
  sections: [
    {
      id: 'accounts',
      layout: 'table',
      rowKey: 'source',
      title: { zh: '平台', en: 'Platforms' },
      description: {
        zh: '最省事的登录方式：机器人主人私聊机器人发 login 命令（如 login qq）扫码。这里可以直接粘贴 Cookie，或退出登录。Cookie 不会显示出来；用 cookie set 存的其他键要在聊天里用 cookie delete 删。',
        en: 'Easiest: the bot owner sends the login command (such as login qq) to the bot in private and scans the code. Here you can paste a cookie or sign out. Cookies are never shown; other keys saved with cookie set are removed in chat with cookie delete.',
      },
      items: 'accounts',
      rowActions: [
        {
          name: 'set-cookie',
          label: { zh: '粘贴 Cookie', en: 'Paste cookie' },
          idParamKey: 'source',
          variant: 'ghost',
          successMessage: { zh: '已保存登录信息', en: 'Sign-in saved' },
          fields: [
            {
              key: 'cookie',
              label: { zh: 'Cookie', en: 'Cookie' },
              type: 'password',
              secret: true,
              required: true,
              hint: { zh: '从浏览器登录网页版后复制；会替换原来的登录信息', en: 'Copy it after signing in on the web; it replaces the saved sign-in' },
            },
          ],
        },
        {
          name: 'sign-out',
          label: { zh: '退出登录', en: 'Sign out' },
          idParamKey: 'source',
          variant: 'danger',
          hidden: (row: MusicConsoleAccount) => row.state !== 'signed-in',
          confirm: { zh: '确定删除这个平台的登录信息？之后点歌按未登录搜索。', en: 'Delete this sign-in? Searches then run signed out.' },
          confirmLabel: { zh: '退出登录', en: 'Sign out' },
          successMessage: { zh: '已退出登录', en: 'Signed out' },
        },
      ],
      columns: [
        { key: 'source', label: { zh: '平台', en: 'Platform' }, type: 'badge', toneMap: { qq: 'neutral', netease: 'neutral' }, labels: SOURCE_LABELS },
        {
          key: 'state',
          label: { zh: '状态', en: 'Status' },
          type: 'badge',
          toneMap: { 'signed-in': 'success', 'signed-out': 'neutral' },
          labels: { 'signed-in': { zh: '已登录', en: 'Signed in' }, 'signed-out': { zh: '没登录', en: 'Signed out' } },
        },
        {
          key: 'otherKeys',
          label: { zh: '其他已存的键', en: 'Other saved keys' },
          render: (value) => (typeof value === 'string' && value ? value : '—'),
        },
        {
          key: 'updatedAt',
          label: { zh: '登录时间', en: 'Signed in at' },
          render: (value, _row, ctx) => {
            const time = typeof value === 'string' && value ? new Date(value) : undefined;
            if (!time || Number.isNaN(time.getTime())) return '—';
            return time.toLocaleString(ctx.locale === 'en' ? 'en' : 'zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          },
        },
      ],
    },
  ],
});
