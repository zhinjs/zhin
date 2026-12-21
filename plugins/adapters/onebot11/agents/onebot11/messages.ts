import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    groupRequired: "此操作仅支持当前 QQ 群",
    setFailed: "设置失败",
    titleChanged: "已将 {p0} 的头衔设为 \"{p1}\"",
  },
  en: {
    groupRequired: "This operation requires the current QQ group",
    setFailed: "Update failed",
    titleChanged: "Title for {p0} set to \"{p1}\"",
  },
});
