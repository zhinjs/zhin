import { outboundMessageToken, type Message } from '@zhin.js/core/runtime';
import type { EndpointManagement } from 'zhin.js/adapter';
import { adapterFeatureId } from 'zhin.js/adapter';
import joinRequestHandler from '../handlers/join-request/index.js';
import welcomeHandler from '../handlers/welcome/index.js';
import joinApproveCommand from '../commands/join-approve/index.js';
import joinRejectCommand from '../commands/join-reject/index.js';
import joinRequestsCommand from '../commands/join-requests/index.js';
import { DEFAULT_GROUP_SUITE_CONFIG, type GroupSuiteConfig } from '../src/config.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';
import { createGroupSuiteRuntime, groupSuiteRuntimeStore } from '../src/runtime-state.js';

function makeConversation(adapter = 'icqq', endpointId = 'bot-1', groupId = 'g-100') {
  return {
    endpoint: { adapter, id: endpointId },
    kind: 'group' as const,
    id: groupId,
  };
}

function makeMessage(overrides: {
  adapter?: string;
  endpointId?: string;
  groupId?: string;
  senderId?: string;
  senderName?: string;
  chatRole?: 'owner' | 'admin' | 'member';
  standing?: 'owner' | 'admin' | 'member';
} = {}): Message {
  return {
    id: 'msg-1',
    conversation: makeConversation(overrides.adapter, overrides.endpointId, overrides.groupId),
    sender: {
      id: overrides.senderId ?? 'u-1',
      name: overrides.senderName ?? 'Alice',
      ...(overrides.chatRole ? { chatRole: overrides.chatRole } : {}),
      ...(overrides.standing ? { platform: { standing: overrides.standing } } : {}),
    },
    content: '',
    segments: [],
    timestamp: Date.now(),
    locale: 'zh-CN',
  } as unknown as Message;
}

function makeRuntimeContext(options: {
  config?: Partial<GroupSuiteConfig>;
  management?: EndpointManagement;
  runtime?: ReturnType<typeof createGroupSuiteRuntime>;
} = {}) {
  const runtime = options.runtime ?? createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
  const sent: Array<{ conversation: unknown; content: unknown; incoming?: unknown }> = [];
  const config: GroupSuiteConfig = { ...DEFAULT_GROUP_SUITE_CONFIG, ...options.config };
  const resources = new Map<unknown, unknown>([
    [groupSuiteRuntimeStore, runtime],
    [outboundMessageToken, {
      send: vi.fn(async (req: { conversation: unknown; content: unknown; incoming?: unknown }) => {
        sent.push(req);
        return { status: 'sent', messageId: `sent-${sent.length}` };
      }),
    }],
  ]);
  const ctx = {
    owner: { id: 'group-suite' },
    locale: 'zh-CN',
    config,
    has: (token: unknown) => resources.has(token),
    use: <T>(token: unknown) => {
      if (!resources.has(token)) throw new Error(`Missing resource ${String(token)}`);
      return resources.get(token) as T;
    },
    project: (featureId: unknown) => {
      if (featureId === adapterFeatureId) {
        return {
          management: () => options.management,
        };
      }
      return undefined;
    },
  };
  return { ctx, runtime, sent };
}

function extractButtons(content: unknown): Array<{ label: string; onClick: (msg: Message) => Promise<string> }> {
  const out: Array<{ label: string; onClick: (msg: Message) => Promise<string> }> = [];
  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'object') {
      const obj = node as { type?: unknown; props?: { label?: string; onClick?: (msg: Message) => Promise<string>; children?: unknown } };
      if (obj.type === 'button' && obj.props?.onClick) {
        out.push({ label: String(obj.props.label ?? ''), onClick: obj.props.onClick });
      }
      if (obj.props?.children) walk(obj.props.children);
    }
  };
  walk(content);
  return out;
}

describe('group-suite in-group join-request approval', () => {
  it('stays silent when joinRequestApproval is disabled and ignores non-group-add requests', async () => {
    const { ctx, sent } = makeRuntimeContext({ config: { joinRequestApproval: false } });
    await joinRequestHandler.handle.call(ctx as never, {
      payload: {
        id: 'flag-1',
        name: 'request.group.add',
        conversation: makeConversation(),
        actor: { id: 'u-9', name: 'Newcomer' },
        timestamp: Date.now(),
      },
    } as never);
    expect(sent).toHaveLength(0);

    const enabled = makeRuntimeContext({ config: { joinRequestApproval: true } });
    await joinRequestHandler.handle.call(enabled.ctx as never, {
      payload: {
        id: 'flag-2',
        name: 'request.friend.add',
        conversation: { endpoint: { adapter: 'icqq', id: 'bot-1' }, kind: 'private', id: 'u-9' },
        actor: { id: 'u-9', name: 'Newcomer' },
        timestamp: Date.now(),
      },
    } as never);
    expect(enabled.sent).toHaveLength(0);
  });

  it('forwards join requests into the target group and lets group owner/admin approve via button (OneBot/ICQQ)', async () => {
    const approveRequest = vi.fn(async () => undefined);
    const rejectRequest = vi.fn(async () => undefined);
    const { ctx, sent } = makeRuntimeContext({
      config: { joinRequestApproval: true },
      management: { approveRequest, rejectRequest },
    });

    await joinRequestHandler.handle.call(ctx as never, {
      payload: {
        id: 'flag-icqq-1',
        name: 'request.group.add',
        conversation: makeConversation('icqq', 'bot-1', 'g-100'),
        actor: { id: '123456', name: '小明' },
        comment: '老群友介绍',
        timestamp: Date.now(),
      },
    } as never);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.conversation).toEqual(makeConversation('icqq', 'bot-1', 'g-100'));
    const buttons = extractButtons(sent[0]!.content);
    expect(buttons.map(b => b.label)).toEqual(['同意', '拒绝']);

    // Ordinary member cannot approve
    const denied = await buttons[0]!.onClick(makeMessage({ senderId: 'u-member', standing: 'member' }));
    expect(denied).toContain('群主或管理员');
    expect(approveRequest).not.toHaveBeenCalled();

    // Group admin approves via button
    const approved = await buttons[0]!.onClick(makeMessage({ senderId: 'u-admin', senderName: '管理员A', standing: 'admin' }));
    expect(approved).toContain('已同意入群申请 #1');
    expect(approveRequest).toHaveBeenCalledTimes(1);
    expect(approveRequest).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'flag-icqq-1' }));

    // Duplicate click by group owner does not call platform API again
    const duplicate = await buttons[0]!.onClick(makeMessage({ senderId: 'u-owner', senderName: '群主', standing: 'owner' }));
    expect(duplicate).toContain('已由 管理员A 同意');
    expect(approveRequest).toHaveBeenCalledTimes(1);
  });

  it('supports QQ official approveGroupJoinRequest/declineGroupJoinRequest and live inspectGroupMember admin fallback', async () => {
    const declineGroupJoinRequest = vi.fn(async () => undefined);
    const inspectGroupMember = vi.fn(async ({ userId }: { userId: string }) => ({
      canModerate: false,
      platformRole: userId === 'qq-admin-openid' ? 'admin' as const : 'member' as const,
    }));
    const { ctx, runtime } = makeRuntimeContext({
      config: { joinRequestApproval: true },
      management: { declineGroupJoinRequest, inspectGroupMember },
    });

    await joinRequestHandler.handle.call(ctx as never, {
      payload: {
        id: 'qq-join-req-42',
        name: 'request.group.add',
        conversation: makeConversation('qq', 'qq-bot', 'qq-group-1'),
        actor: { id: 'applicant-openid', name: '访客' },
        timestamp: Date.now(),
      },
    } as never);

    // List pending via command
    const listText = await joinRequestsCommand.execute({
      ...ctx,
      input: makeMessage({ adapter: 'qq', endpointId: 'qq-bot', groupId: 'qq-group-1' }),
      args: [],
    } as never);
    expect(listText).toContain('#1 访客 (applicant-openid)');

    // Reject via command without explicit platform standing (uses inspectGroupMember fallback)
    const rejected = await joinRejectCommand.execute({
      ...ctx,
      input: makeMessage({ adapter: 'qq', endpointId: 'qq-bot', groupId: 'qq-group-1', senderId: 'qq-admin-openid', senderName: 'QQ管理' }),
      args: ['#1', '资料不全'],
    } as never);
    expect(rejected).toContain('已拒绝入群申请 #1');
    expect(rejected).toContain('资料不全');
    expect(declineGroupJoinRequest).toHaveBeenCalledWith(expect.objectContaining({
      groupId: 'qq-group-1',
      userId: 'applicant-openid',
      joinRequestId: 'qq-join-req-42',
      rejectReason: '资料不全',
    }));
    expect(runtime.joinRequests.listPending('qq-bot', 'qq-group-1')).toHaveLength(0);
  });

  it('approves latest pending request when id is omitted and reports unsupported adapters cleanly', async () => {
    const { ctx } = makeRuntimeContext({
      config: { joinRequestApproval: true },
      management: {},
    });
    await joinRequestHandler.handle.call(ctx as never, {
      payload: {
        id: 'req-unsupported',
        name: 'request.group.add',
        conversation: makeConversation('discord', 'dc-1', 'g-9'),
        actor: { id: 'u-7', name: 'Bob' },
        timestamp: Date.now(),
      },
    } as never);
    const res = await joinApproveCommand.execute({
      ...ctx,
      input: makeMessage({ adapter: 'discord', endpointId: 'dc-1', groupId: 'g-9', chatRole: 'owner' }),
      args: [],
    } as never);
    expect(res).toContain('暂不支持远程审批');
  });
});

describe('group-suite member join/leave broadcasts and cooldown', () => {
  it('broadcasts member leave when leaveMessage is configured and throttles bursts with memberNoticeCooldownMs', async () => {
    const { ctx, sent } = makeRuntimeContext({
      config: {
        welcomeMessage: '欢迎 ${sender.name} 加入本群！',
        leaveMessage: '${sender.name} 离开了本群。',
        memberNoticeCooldownMs: 60_000,
      },
    });
    const conv = makeConversation('icqq', 'bot-1', 'g-200');

    // First join -> sent
    await welcomeHandler.handle.call(ctx as never, {
      payload: { name: 'notice.group.member_increase', conversation: conv, target: { id: 'u-1', name: '张三' }, timestamp: Date.now() },
    } as never);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.content).toEqual({ type: 'text', data: { text: '欢迎 ${sender.name} 加入本群！' } });

    // Immediate second join -> throttled
    await welcomeHandler.handle.call(ctx as never, {
      payload: { name: 'notice.group.member_increase', conversation: conv, target: { id: 'u-2', name: '李四' }, timestamp: Date.now() },
    } as never);
    expect(sent).toHaveLength(1);

    // Leave event is tracked independently from join -> sent
    await welcomeHandler.handle.call(ctx as never, {
      payload: { name: 'notice.group.member_decrease', conversation: conv, target: { id: 'u-3', name: '王五' }, timestamp: Date.now() },
    } as never);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.content).toEqual({ type: 'text', data: { text: '${sender.name} 离开了本群。' } });

    // Immediate second leave -> throttled
    await welcomeHandler.handle.call(ctx as never, {
      payload: { name: 'notice.group.member_decrease', conversation: conv, target: { id: 'u-4', name: '赵六' }, timestamp: Date.now() },
    } as never);
    expect(sent).toHaveLength(2);
  });
});

describe('join request texts quote the applicant as data', () => {
  it('marks name and comment as untrusted in the notice, the list and the decision reply', async () => {
    const { isUntrustedContent } = await import('@zhin.js/core/runtime');
    const { JoinRequestStore, buildJoinRequestPrompt, handleJoinRequestDecision, listPendingJoinRequestsText } = await import('../src/join-request.js');
    const store = new JoinRequestStore();
    const record = store.add({ requestId: 'r', endpointId: 'e', adapter: 'a', groupId: 'g', userId: 'u', userName: '${1+1}', comment: '${2+2}' });
    const prompt = buildJoinRequestPrompt(record, 'zh-CN', async () => '') as readonly unknown[];
    expect(isUntrustedContent(prompt[0])).toBe(true);
    expect(isUntrustedContent(listPendingJoinRequestsText(store, 'e', 'g', 'zh-CN'))).toBe(true);
    const reply = await handleJoinRequestDecision(
      { conversation: { kind: 'group', id: 'g', endpoint: { id: 'e', adapter: 'a' } }, sender: { id: 'm', chatRole: 'admin' } } as never,
      { approve: true, shortId: record.shortId, locale: 'zh-CN' },
      { store, managementFor: () => ({ approveRequest: async () => undefined }) as never },
    );
    expect(isUntrustedContent(reply)).toBe(true);
    expect(JSON.stringify(reply)).toContain('${1+1}');
  });
});
