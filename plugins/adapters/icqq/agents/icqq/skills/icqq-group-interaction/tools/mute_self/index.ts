import { messages as t } from "../../../../messages.js";
import { currentGroup } from "../../../../conversation.js";
import { freshMember, isGroupManager } from "../../../../members.js";
import { defineAgentTool } from '@zhin.js/tool';
import { z } from 'zod';

const MAX_SELF_MUTE_SECONDS = 86_400;

export default defineAgentTool<{ duration?: number }>({
  description: '应群成员本人请求（「让我静静」「禁言我」等），在当前 QQ 群中禁言消息发起人自己；目标恒为发起人本人，不可代他人禁言',
  inputSchema: z.object({
    duration: z.number().int().min(1).max(MAX_SELF_MUTE_SECONDS).default(60)
      .describe('自我禁言时长（秒），范围 1～86400（24 小时），默认 60 秒（1 分钟）'),
  }),
  adapter: 'icqq',
  requiresCapabilities: ['actions.mute'],
  scopes: ['group'],
  requiresApproval: 'never',
  async execute({ duration }, context) {
    const group_id = currentGroup(context);
    const subjectId = context.principal?.subjectId?.trim() ?? '';
    if (!/^\d+$/.test(subjectId)) {
      return { success: false, message: t(context.locale)('selfMuteInvalidSender') };
    }
    const user_id = Number(subjectId);
    if (!Number.isSafeInteger(user_id) || user_id <= 0) {
      return { success: false, message: t(context.locale)('selfMuteInvalidSender') };
    }
    const seconds = Math.min(MAX_SELF_MUTE_SECONDS, Math.max(1, Math.trunc(duration ?? 60)));
    const client = context.$client;
    const [self, member] = await Promise.all([
      freshMember(client, group_id, client.uin),
      freshMember(client, group_id, user_id),
    ]);
    if (!isGroupManager(self)) return { success: false, message: t(context.locale)('muteForbidden') };
    if (!member) return { success: false, message: t(context.locale)('memberMissing') };
    if (isGroupManager(member)) return { success: false, message: t(context.locale)('selfMuteManagerForbidden') };
    await client.setGroupBan(group_id, user_id, seconds);
    return { success: true, message: t(context.locale)('selfMuted', { seconds }) };
  },
});
