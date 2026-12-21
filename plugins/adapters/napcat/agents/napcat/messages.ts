import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    messageOutsideGroup: "该消息不在当前群中",
    conversationRequired: "此操作仅支持当前 QQ 群或私聊",
    privateRequired: "此操作仅支持当前私聊",
    messageOutsideConversation: "该消息不在当前会话中",
    hostMediaRefused: "{p0} 只能是 http(s) 链接、base64:// 数据或平台文件标识，不能是本机路径",
    forwardTooDeep: "合并转发嵌套过深",
    groupRequired: "此操作仅支持当前 QQ 群",
    likesSent: "已给 {p0} 点赞 {p1} 次",
    memberTitleSet: "已设置 {p0} 头衔为 \"{p1}\"",
    pokeTargetRequired: "群聊中请指定要戳的成员",
    userPoked: "已戳 {p0}",
  },
  en: {
    messageOutsideGroup: "The message is not in the current group",
    conversationRequired: "This operation requires the current QQ group or private chat",
    privateRequired: "This operation requires the current private chat",
    messageOutsideConversation: "The message is not in the current conversation",
    hostMediaRefused: "{p0} must be an http(s) URL, base64:// data or a platform file token, not a local path",
    forwardTooDeep: "The merged forward is nested too deeply",
    groupRequired: "This operation requires the current QQ group",
    likesSent: "Sent {p1} likes to {p0}",
    memberTitleSet: "Title for {p0} set to \"{p1}\"",
    pokeTargetRequired: "Name the group member to poke",
    userPoked: "Poked {p0}",
  },
});
