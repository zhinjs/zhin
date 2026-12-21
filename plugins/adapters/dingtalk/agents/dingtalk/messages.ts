import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    createFailed: "创建失败",
    chatCreated: "群聊创建成功: {p0}",
    sendFailed: "发送失败",
    workNoticeSent: "工作通知已发送",
    addFailed: "添加失败",
    membersAdded: "成员添加成功",
    chatUpdated: "群聊设置已更新",
  },
  en: {
    createFailed: "Creation failed",
    chatCreated: "Group chat created: {p0}",
    sendFailed: "Delivery failed",
    workNoticeSent: "Work notification sent",
    addFailed: "Could not add members",
    membersAdded: "Members added",
    chatUpdated: "Group chat settings updated",
  },
});
