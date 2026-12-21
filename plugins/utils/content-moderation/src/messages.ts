import { createTranslator } from 'zhin.js/i18n';

export const moderationMessages = createTranslator({
  "zh-CN": {
    blocked: '消息含不当内容，已拦截。',
    advertising: '请勿发布未经请求的广告或引流信息',
    abuse: '请勿针对他人进行人身攻击',
    warning: '警告',
    reminder: '提醒',
    notice: '{action}。{rule}。',
  },
  en: {
    blocked: 'This message contains inappropriate content and was blocked.',
    advertising: 'Do not post unsolicited advertising or promotional invitations',
    abuse: 'Do not direct personal attacks at others',
    warning: 'Warning',
    reminder: 'Reminder',
    notice: '{action}. {rule}.',
  },
});
