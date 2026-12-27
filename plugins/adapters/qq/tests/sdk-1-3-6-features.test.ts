import { ApiError } from 'qq-official-bot';
import { rootPluginId } from 'zhin.js';
import { qqDeliveryFailure } from '../src/delivery-error.js';
import { hasQqGroupAdminPermission, qqGroupAnnounces } from '../src/group-admin.js';
import { extractSuggestPrompts, formatOutboundMessages } from '../src/outbound.js';
import { QqActiveMessageGate, QqPassiveReplyLedger } from '../src/passive-reply.js';
import { sendQqMessages } from '../src/qq-send.js';
import { syncQqGroupStatusFromNotice } from '../src/side-event-dispatch.js';
import groupAnnouncesTool from '../agents/qq/skills/qq-group-directory/tools/group_announces/index.js';
import type { QqToolContext } from '../agents/qq/conversation.js';

describe('qq-official-bot 1.3.6 integration and graceful degradation', () => {
  describe('ApiError delivery diagnostics', () => {
    it('projects ApiError err_code, status, url, traceId and non-retryable rejection', () => {
      const error = new ApiError('Request "/v2/groups/g1/messages" failed with code(40034105): denied', {
        code: 40034105,
        status: 403,
        url: '/v2/groups/g1/messages',
        traceId: 'trace-xyz',
        data: { err_code: 40034105, message: 'denied' },
      });
      const { failure, diagnostic } = qqDeliveryFailure(error);
      expect(failure.code).toBe('platform_rejected');
      expect(failure.disposition).toBe('rejected');
      expect(diagnostic).toMatchObject({
        stage: 'send_message',
        httpStatus: 403,
        platformCode: 40034105,
        traceId: 'trace-xyz',
        retryable: false,
      });
    });

    it('keeps retryable ApiError (50000000-59999999) as delivery_unconfirmed rather than platform_rejected', () => {
      const error = new ApiError('Request "/v2/groups/g1/messages" failed with code(50000001): internal', {
        code: 50000001,
        status: 500,
        url: '/v2/groups/g1/messages',
        traceId: 'trace-500',
        data: { err_code: 50000001 },
      });
      const { failure, diagnostic } = qqDeliveryFailure(error);
      expect(failure.code).toBe('delivery_unconfirmed');
      expect(failure.disposition).toBe('unknown');
      expect(diagnostic).toMatchObject({
        platformCode: 50000001,
        httpStatus: 500,
        traceId: 'trace-500',
        retryable: true,
      });
    });
  });

  describe('group status notices sync (proactive msg & recv scope)', () => {
    it('blocks and immediately unblocks activeGate on bot_proactive_msg_change', () => {
      const ledger = new QqPassiveReplyLedger();
      const activeGate = new QqActiveMessageGate();

      syncQqGroupStatusFromNotice(
        'notice.group.bot_proactive_msg_change',
        { group_id: 'g-1', allow_proactive_msg: false },
        ledger,
        activeGate,
      );
      expect(activeGate.blocked('group', 'g-1')).toBe(true);

      syncQqGroupStatusFromNotice(
        'notice.group.bot_proactive_msg_change',
        { group_id: 'g-1', allow_proactive_msg: true },
        ledger,
        activeGate,
      );
      expect(activeGate.blocked('group', 'g-1')).toBe(false);
    });

    it('records event_id from bot_recv_scope_change into passive reply ledger and ignores malformed events', () => {
      const ledger = new QqPassiveReplyLedger();
      const activeGate = new QqActiveMessageGate();

      syncQqGroupStatusFromNotice(
        'notice.group.bot_recv_scope_change',
        { group_id: 'g-2', event_id: 'evt-recv-1' },
        ledger,
        activeGate,
      );
      expect(ledger.acquire('group', 'g-2')).toEqual({ source: { event_id: 'evt-recv-1' }, msgSeq: 1 });

      // Graceful no-op on missing fields
      expect(() => syncQqGroupStatusFromNotice('notice.group.bot_recv_scope_change', {}, ledger, activeGate)).not.toThrow();
      expect(() => syncQqGroupStatusFromNotice('notice.group.bot_proactive_msg_change', null, ledger, activeGate)).not.toThrow();
    });
  });

  describe('admin_permissions check with fallback', () => {
    it('honours fine-grained admin_permissions when present and degrades to member_role when absent', () => {
      expect(hasQqGroupAdminPermission({
        member_role: 'admin',
        admin_permissions: [{ permission: 'restrict_chat', enabled: false } as never],
      }, 'restrict_chat' as never)).toBe(false);

      expect(hasQqGroupAdminPermission({
        member_role: 'admin',
        admin_permissions: [{ permission: 'restrict_chat', enabled: true } as never],
      }, 'restrict_chat' as never)).toBe(true);

      // Degrades cleanly when admin_permissions is omitted
      expect(hasQqGroupAdminPermission({ member_role: 'admin' }, 'restrict_chat' as never)).toBe(true);
      expect(hasQqGroupAdminPermission({ member_role: 'member' }, 'restrict_chat' as never)).toBe(false);
    });
  });

  describe('group_announces tool and helper', () => {
    function makeToolContext(client: unknown): QqToolContext {
      const abort = new AbortController();
      return {
        locale: 'zh-CN',
        $client: client,
        signal: abort.signal,
        owner: { id: rootPluginId() },
        origin: {
          kind: 'im',
          platform: 'qq',
          endpoint: 'bot-1',
          scope: 'group',
          sceneId: 'g-100',
          conversation: { endpoint: { adapter: 'qq', id: 'bot-1' }, kind: 'group', id: 'g-100' },
        },
        principal: { subjectId: 'u-1', roles: [] },
        use: () => { throw new Error('unused'); },
      } as unknown as QqToolContext;
    }

    it('fetches group announcements via getGroupAnnounces and falls back to group(id).announces()', async () => {
      const getGroupAnnounces = vi.fn(async () => ({
        announces: [{ announce_id: 'a-1', content: '欢迎入群' }],
        next_cursor: 'c-2',
      }));
      const res = await groupAnnouncesTool.execute({ cursor: 'c-1' }, makeToolContext({ getGroupAnnounces }));
      expect(getGroupAnnounces).toHaveBeenCalledWith('g-100', { cursor: 'c-1' });
      expect(res).toEqual({
        success: true,
        announces: [{ announce_id: 'a-1', content: '欢迎入群' }],
        next_cursor: 'c-2',
      });

      const announces = vi.fn(async () => ({ announces: [], next_cursor: '' }));
      const fallback = await qqGroupAnnounces({ group: () => ({ announces }) } as never, { groupId: 'g-100' });
      expect(announces).toHaveBeenCalledWith(undefined);
      expect(fallback).toEqual({ announces: [], next_cursor: '' });
    });

    it('degrades gracefully on permission ApiError (11253) without throwing', async () => {
      const getGroupAnnounces = vi.fn(async () => {
        throw new ApiError('no permission', { code: 11253, status: 403, url: '/v2/groups/g-100/announces', data: { err_code: 11253 } });
      });
      const res = await groupAnnouncesTool.execute({}, makeToolContext({ getGroupAnnounces }));
      expect(res).toMatchObject({ success: false, code: 11253 });
    });
  });

  describe('C2C suggestPrompt projection and graceful degradation', () => {
    it('extracts suggest_prompt segments and strips them from physical outbound messages', () => {
      const payload = [
        { type: 'text', data: { text: '你好！' } },
        { type: 'suggest_prompt', data: { prompts: ['今天天气', { text: '帮我写周报' }, '   ', '第三条', '超出会被截断'] } },
      ];
      expect(extractSuggestPrompts(payload)).toEqual(['今天天气', { text: '帮我写周报' }, '第三条']);
      expect(formatOutboundMessages(payload)).toEqual(['你好！']);
    });

    it('attaches suggestPrompt on C2C text sends and drops it on group or media sends', async () => {
      const sendPrivateMessage = vi.fn(async () => ({ id: 'm-1' }));
      const sendGroupMessage = vi.fn(async () => ({ id: 'm-2' }));
      const bot = { sendPrivateMessage, sendGroupMessage } as never;
      const ledger = new QqPassiveReplyLedger();
      const activeGate = new QqActiveMessageGate();
      const ctx = { bot, ledger, activeGate, log: () => undefined };

      // C2C text -> keeps suggestPrompt
      await sendQqMessages(ctx, {
        conversation: { endpoint: { adapter: 'qq', id: 'bot-1' }, kind: 'private', id: 'u-1' },
        messages: ['你好'],
        suggestPrompt: ['继续聊', '查天气'],
      });
      expect(sendPrivateMessage).toHaveBeenLastCalledWith('u-1', '你好', undefined, { suggestPrompt: ['继续聊', '查天气'] });

      // Group text -> gracefully drops suggestPrompt
      await sendQqMessages(ctx, {
        conversation: { endpoint: { adapter: 'qq', id: 'bot-1' }, kind: 'group', id: 'g-1' },
        messages: ['大家好'],
        suggestPrompt: ['继续聊'],
      });
      expect(sendGroupMessage).toHaveBeenLastCalledWith('g-1', '大家好', undefined, undefined);

      // C2C image -> gracefully drops suggestPrompt
      await sendQqMessages(ctx, {
        conversation: { endpoint: { adapter: 'qq', id: 'bot-1' }, kind: 'private', id: 'u-1' },
        messages: [[{ type: 'image', data: { url: 'https://example.com/a.png' } }]],
        suggestPrompt: ['继续聊'],
      });
      expect(sendPrivateMessage).toHaveBeenLastCalledWith(
        'u-1',
        [{ type: 'image', data: { url: 'https://example.com/a.png' } }],
        undefined,
        undefined,
      );
    });
  });
});
