import { createTranslator } from '@zhin.js/kernel';

export const gameMessages = createTranslator({
  "zh-CN": {
    chooseNumber: '回复数字选择',
    replyOrdinalOrLabel: '回复序号或按钮文字也可以',
    replyLabel: '回复按钮文字也可以',
    lobby: '🎮 游戏大厅',
    noGames: '暂无已加载的游戏插件。',
    installGame: '安装并启用 `@zhin.js/plugin-guess-number` 等游戏包后重试。',
    loaded: '已加载：',
    startHint: '发送对应命令开始；进行中可按各游戏说明直接回复。',
    conflict: '你在当前频道已有进行中的「{active}」对局，请先结束它，再开始「{requested}」。',
    stale: '{icon} {title}对局因长时间无操作已结束。',
  },
  en: {
    chooseNumber: 'Reply with a number to choose',
    replyOrdinalOrLabel: 'You can also reply with the number or the button text',
    replyLabel: 'You can also reply with the button text',
    lobby: '🎮 Game lobby',
    noGames: 'No game plugins are loaded.',
    installGame: 'Install and enable a game package such as `@zhin.js/plugin-guess-number`, then try again.',
    loaded: 'Loaded:',
    startHint: 'Send a listed command to start; follow the game instructions to reply during play.',
    conflict: 'You already have an active “{active}” game in this channel. Finish it before starting “{requested}”.',
    stale: '{icon} The {title} game ended due to inactivity.',
  },
});
