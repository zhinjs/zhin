import type { ConsoleRpcExtendedCtx, ExtendedRpcResult } from './contracts.js';
import { addSchedule, listSchedule, mutateSchedule, runScheduleNow, setScheduleAgent, updateSchedule, validateSchedule } from './schedule-rpc.js';
import {
  actOnRequest, listInbox, listInboxMessages, listPendingRequests, listRecentInboxMessages,
  mapNoticeRow, mapRequestRow, markInboxConsumed, TABLE_NOTICE, TABLE_REQUEST,
} from './inbox-rpc.js';
import { cancelLogin, controlLogin, getLoginFlow, listLoginFlows, listLoginPending, submitLogin } from './login-rpc.js';
import {
  deleteFriend, groupWriteOp, listChannels, listFriends, listGroupMembers, listGroups,
} from './endpoint-rpc.js';
import { mutateWorkroomKnowledge, mutateWorkroomProfile } from './workroom-rpc.js';

export async function dispatchExtendedConsoleRpc(
  type: string,
  data: Record<string, unknown> | undefined,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult | undefined> {
  // Callers authorize every message against the ADR 0049 permission map before dispatch.
  const d = data ?? {};

  switch (type) {
    case 'schedule:list':
      return listSchedule(ctx, d);

    case 'schedule:validate':
      return validateSchedule(d);

    case 'schedule:add':
      return addSchedule(d, ctx);
    case 'schedule:update':
      return updateSchedule(d, ctx);
    case 'schedule:run':
      return runScheduleNow(d, ctx);
    case 'schedule:set-agent':
      return setScheduleAgent(d, ctx);
    case 'schedule:remove':
    case 'schedule:pause':
    case 'schedule:resume':
      return mutateSchedule(type, d, ctx);

    case 'request.list':
      return listPendingRequests(d, ctx);
    case 'inbox.requests':
      return listInbox(d, ctx, TABLE_REQUEST, 'requests', mapRequestRow);
    case 'inbox.notices':
      return listInbox(d, ctx, TABLE_NOTICE, 'notices', mapNoticeRow);
    case 'inbox.messages':
      return listInboxMessages(d, ctx);
    case 'inbox.recent':
      return listRecentInboxMessages(d, ctx);

    case 'request.approve':
    case 'request.reject':
      return actOnRequest(type, d, ctx);

    case 'login.list':
      return listLoginPending(d, ctx);
    case 'login.submit':
      return submitLogin(d, ctx);
    case 'login.cancel':
      return cancelLogin(d, ctx);
    case 'login.flow.list':
      return listLoginFlows(d, ctx);
    case 'login.flow.get':
      return getLoginFlow(d, ctx);
    case 'login.relogin':
    case 'login.refresh':
      return controlLogin(type, d, ctx);

    case 'request.consumed':
      return markInboxConsumed(d, ctx, TABLE_REQUEST);
    case 'notice.consumed':
      return markInboxConsumed(d, ctx, TABLE_NOTICE);

    case 'endpoint.friends':
      return listFriends(d, ctx);
    case 'endpoint.groups':
      return listGroups(d, ctx);
    case 'endpoint.channels':
      return listChannels(d, ctx);
    case 'endpoint.group_members':
      return listGroupMembers(d, ctx);

    case 'endpoint.group_kick':
      return groupWriteOp(d, ctx, {
        method: 'kickGroupMember',
        unsupported: '踢出群成员',
      });
    case 'endpoint.group_mute':
      return groupWriteOp(d, ctx, {
        method: 'muteGroupMember',
        unsupported: '禁言群成员',
      });
    case 'endpoint.group_admin':
      return groupWriteOp(d, ctx, {
        method: 'setGroupAdmin',
        unsupported: '设置群管理员',
      });
    case 'endpoint.delete_friend':
      return deleteFriend(d, ctx);

    case 'workroom.profile.status':
    case 'workroom.profile.bootstrap':
    case 'workroom.profile.pack.publish':
    case 'workroom.profile.publish':
    case 'workroom.profile.rollback':
    case 'workroom.profile.policy.publish':
      return mutateWorkroomProfile(type, d, ctx);

    case 'workroom.knowledge.get':
    case 'workroom.knowledge.publish':
    case 'workroom.knowledge.rollback':
      return mutateWorkroomKnowledge(type, d, ctx);

    default:
      return undefined;
  }
}
