import { defineAgentTool } from '@zhin.js/tool';
import { z } from 'zod';
import { currentGroup, qqDeliveryFailure, qqGroupAnnounces } from '../../../../conversation.js';

export default defineAgentTool<{ cursor?: string }>({
  description: '获取当前 QQ 群的群公告列表（按时间倒序；入群须知仅在首页出现且排在最前）',
  adapter: 'qq',
  scopes: ['group'],
  requiresApproval: 'never',
  readOnly: true,
  // ADR 0067 D1: returns text other people can write, so it is external content, not trusted output.
  tags: ['external_content'],
  inputSchema: z.object({
    cursor: z.string().optional().describe('分页游标，留空获取首页'),
  }),
  async execute({ cursor }, context) {
    try {
      const result = await qqGroupAnnounces(context.$client, {
        groupId: currentGroup(context),
        ...(cursor ? { cursor } : {}),
        signal: context.signal,
      });
      return {
        success: true,
        announces: result.announces,
        next_cursor: result.next_cursor,
      };
    } catch (error) {
      const { diagnostic } = qqDeliveryFailure(error);
      return {
        success: false,
        ...(diagnostic.platformCode !== undefined ? { code: diagnostic.platformCode } : {}),
        message: error instanceof Error ? error.message : String(error),
      };
    }
  },
});
