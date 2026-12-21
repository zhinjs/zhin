import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    channelRequired: "此操作仅支持当前 Slack 频道",
    operationFailed: "操作失败",
    channelArchived: "已归档频道",
    channelInvited: "已邀请用户加入频道",
    purposeUpdated: "频道用途已更新",
    topicUpdated: "已设置频道话题",
    channelRestored: "频道已恢复",
    slackReactionAdded: "已添加反应 :{p0}:",
    messageEdited: "消息已编辑",
    messagePinned: "已置顶消息",
    slackReactionRemoved: "已移除反应 :{p0}:",
    messageUnpinned: "已取消置顶",
    slackUserMissing: "Slack 用户不存在: {p0}",
  },
  en: {
    channelRequired: "This operation requires the current Slack channel",
    operationFailed: "Operation failed",
    channelArchived: "Channel archived",
    channelInvited: "Users invited to the channel",
    purposeUpdated: "Channel purpose updated",
    topicUpdated: "Channel topic updated",
    channelRestored: "Channel restored",
    slackReactionAdded: "Reaction added: :{p0}:",
    messageEdited: "Message edited",
    messagePinned: "Message pinned",
    slackReactionRemoved: "Reaction removed: :{p0}:",
    messageUnpinned: "Message unpinned",
    slackUserMissing: "Slack user does not exist: {p0}",
  },
});
