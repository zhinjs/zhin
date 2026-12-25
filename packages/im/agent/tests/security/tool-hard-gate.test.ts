import { afterEach, describe, expect, it, vi } from 'vitest';
import { rootPluginId } from '@zhin.js/kernel';
import { defineAgentTool } from '@zhin.js/tool';
import type { TurnEvent } from '../../src/event/turn-event.js';
import type { ToolCapability } from '../../src/plugin-runtime/capability-ingress.js';
import { TurnToolRuntime } from '../../src/tool/turn-tool-runtime.js';
import { createTurnIngress, type TurnPolicyContext } from '../../src/turn/turn-ingress.js';
import { createDecisionEvent, type DecisionEventInput, type DecisionEventRecord } from '../../src/decision-events.js';
import type { ApprovalOutcome, ApprovalOutcomePort, ApprovalRequestInput } from '../../src/session/approval-port.js';
import { createBypassApprovalPort } from '../../src/session/approval-review-agent.js';
import {
  CORE_DANGEROUS_TOOLS,
  TOOL_HARD_GATE_POLICY,
  ToolHardGate,
  assessToolInvocation,
  assessToolRisk,
  coreDangerousCategory,
  imApproversFor,
  isImApprovalDeliverable,
  isImApprover,
  resolveToolHardGate,
  resolveToolHardGateImApproval,
  toolLocalName,
  type ToolHardGateControlView,
} from '../../src/security/tool-hard-gate.js';
import { ToolApprovalQueue } from '../../src/security/tool-approval-queue.js';
import { createHostProtectedPaths } from '../../src/security/host-config-paths.js';
import { OpsCooldown } from '../../src/security/ops-cooldown.js';
import { AiControlPlane, type ControlStateModel } from '../../src/control-plane.js';
import { hostControlPlaneSource } from '../../src/security/host-control-plane.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('assessToolRisk', () => {
  it('matches the core list by local name of a qualified tool name', () => {
    expect(toolLocalName('icqq__agents__icqq__skills__icqq-group-admin__group_kick')).toBe('group_kick');
    expect(assessToolRisk({ name: 'icqq__agents__icqq__skills__icqq-group-admin__group_kick' }))
      .toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    expect(CORE_DANGEROUS_TOOLS.get('send_group_notice')).toBe('publish');
    expect(CORE_DANGEROUS_TOOLS.get('send_red_packet')).toBe('funds');
    expect(CORE_DANGEROUS_TOOLS.get('set_avatar')).toBe('identity');
  });

  it('treats group-card edits as member management (ADR 0037 §3)', () => {
    expect(assessToolRisk({ name: 'set_group_card' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    // Scene-management `{prefix}_set_nickname` edits another member's group card (setMemberNickname).
    expect(assessToolRisk({ name: 'discord_set_nickname' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    expect(assessToolRisk({ name: 'set_nickname' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    // Bot self-profile renames keep the identity category under a distinct local name.
    expect(assessToolRisk({ name: 'set_self_nickname' })).toEqual({ risk: 'dangerous', category: 'identity', source: 'core' });
    expect(assessToolRisk({ name: 'icqq__agents__icqq__skills__icqq-group-admin__set_anonymous' }).category).toBe('member');
  });

  it('matches scene-management `{prefix}_{suffix}` tool names by their core suffix', () => {
    const memberSuffixes = ['remove_member', 'ban_member', 'unban_member', 'set_moderator', 'rename_scene',
      'set_scene_muted', 'set_nickname'];
    for (const suffix of memberSuffixes) {
      expect(assessToolRisk({ name: `foo_${suffix}` })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    }
    expect(assessToolRisk({ name: 'lark_ban_member' }).category).toBe('member');
    expect(assessToolRisk({ name: 'my_bot_remove_member' }).category).toBe('member');
    expect(assessToolRisk({ name: 'plugin__discord_remove_member' }).category).toBe('member');
    expect(coreDangerousCategory('discord_send_payment')).toBe('funds');
  });

  it('does not hard-gate reversible single-member mute/unmute tools while keeping whole-group mute and kick hard-gated', () => {
    for (const name of ['set_mute', 'mute', 'mute_member', 'set_group_ban', 'unmute', 'lark_mute_member']) {
      expect(assessToolRisk({ name })).toEqual({ risk: 'safe', category: null, source: 'default' });
    }
    expect(assessToolRisk({ name: 'set_group_whole_ban' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    expect(assessToolRisk({ name: 'foo_set_scene_muted' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
    expect(assessToolRisk({ name: 'group_kick' })).toEqual({ risk: 'dangerous', category: 'member', source: 'core' });
  });

  it('does not suffix-match single-word core names or read-only scene tools', () => {
    expect(coreDangerousCategory('file_transfer')).toBeNull();
    expect(coreDangerousCategory('auto_ban')).toBeNull();
    expect(assessToolRisk({ name: 'foo_list_members' })).toEqual({ risk: 'safe', category: null, source: 'default' });
    expect(assessToolRisk({ name: 'foo_get_scene_info' })).toEqual({ risk: 'safe', category: null, source: 'default' });
    // Exact single-word matches still work.
    expect(coreDangerousCategory('ban')).toBe('member');
  });

  it('never lets a declaration lower a core dangerous tool', () => {
    expect(assessToolRisk({ name: 'group_kick', risk: 'safe' }).risk).toBe('dangerous');
  });

  it('honours declared dangerous tools and their category', () => {
    expect(assessToolRisk({ name: 'wipe_group_album', risk: 'dangerous', riskCategory: 'publish' }))
      .toEqual({ risk: 'dangerous', category: 'publish', source: 'declared' });
  });

  it('lets the Host raise a tool to dangerous but not lower one', () => {
    const settings = resolveToolHardGate({ dangerousTools: ['weather'] });
    expect(assessToolRisk({ name: 'plugin__weather', risk: 'safe' }, settings)).toMatchObject({ risk: 'dangerous', source: 'host' });
    expect(assessToolRisk({ name: 'get_group_members' }, settings)).toEqual({ risk: 'safe', category: null, source: 'default' });
  });

  it('defaults: funds disabled, five-minute approval timeout', () => {
    expect(resolveToolHardGate()).toEqual({
      dangerousTools: [],
      allowFunds: false,
      approvalTimeoutMs: 300_000,
      maxPendingPerScene: 3,
      imApproval: { enabled: false, approverIds: {}, delivery: 'dm', approverGroupId: null },
    });
    expect(resolveToolHardGate({ approvalTimeoutMs: -1, allowFunds: true }).approvalTimeoutMs).toBe(300_000);
    expect(resolveToolHardGate({ maxPendingPerScene: 0 }).maxPendingPerScene).toBe(3);
    expect(resolveToolHardGate({ maxPendingPerScene: 1.5 }).maxPendingPerScene).toBe(3);
    expect(resolveToolHardGate({ maxPendingPerScene: 5 }).maxPendingPerScene).toBe(5);
  });
});

describe('defineAgentTool risk declaration', () => {
  it('accepts risk and riskCategory and rejects unknown values', () => {
    const tool = defineAgentTool({ description: 'kick', risk: 'dangerous', riskCategory: 'member', execute: () => 'ok' });
    expect(tool).toMatchObject({ risk: 'dangerous', riskCategory: 'member' });
    expect(() => defineAgentTool({ description: 'x', risk: 'low' as never, execute: () => 'ok' })).toThrow(/risk/);
    expect(() => defineAgentTool({ description: 'x', riskCategory: 'money' as never, execute: () => 'ok' })).toThrow(/riskCategory/);
  });
});

describe('TurnToolRuntime hard gate', () => {
  it('is not execApprovalMode: bypass cannot run a dangerous tool, the call fails closed', async () => {
    const execute = vi.fn(async () => 'kicked');
    const { turn, events } = fixture({ approval: createBypassApprovalPort() });
    const runtime = new TurnToolRuntime(turn, [tool('group_kick', execute, 'never')]);

    const outcome = await runtime.execute('group_kick', { user_id: 1 }, 'tu-1');

    expect(execute).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect((outcome as { reason: string }).reason).toContain('不要重试');
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool_denied', policy: TOOL_HARD_GATE_POLICY }));
  });

  it('asks once for fresh human approval and runs exactly the approved arguments', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const { turn } = fixture({ approval: port });
    const runtime = new TurnToolRuntime(turn, [tool('group_kick', execute, 'always')]);
    const args = { group_id: 10, user_id: 1, reason: 'spam' };

    await expect(runtime.execute('group_kick', args, 'tu-1')).resolves.toMatchObject({ status: 'completed' });

    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({ humanOnly: true, toolName: 'group_kick', timeoutMs: 300_000 });
    expect(port.requests[0]!.question).toContain('"user_id":1');
    expect(port.requests[0]!.question).toContain('成员管理');
    expect(port.requests[0]!.scopeKey).toContain(TOOL_HARD_GATE_POLICY);
    expect(execute).toHaveBeenCalledWith(args, expect.anything());
  });

  it('does not ask again in the same turn after a denial, even with new arguments or a sibling tool', async () => {
    const kick = vi.fn(async () => 'kicked');
    const ban = vi.fn(async () => 'banned');
    const port = scriptedPort([{ status: 'denied', by: 'user' }]);
    const audit = auditSink();
    const { turn } = fixture({ approval: port });
    const runtime = new TurnToolRuntime(turn, [tool('group_kick', kick, 'never'), tool('set_group_whole_ban', ban, 'never')], { decisionAudit: audit });

    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    await expect(runtime.execute('group_kick', { user_id: 2 }, 'tu-2')).resolves.toMatchObject({ status: 'denied' });
    await expect(runtime.execute('set_group_whole_ban', { enable: true }, 'tu-3')).resolves.toMatchObject({ status: 'denied' });

    expect(port.requests).toHaveLength(1);
    expect(kick).not.toHaveBeenCalled();
    expect(ban).not.toHaveBeenCalled();
    expect(audit.codes()).toEqual([
      'tool_approval:defer:tool_approval_requested',
      'tool_approval:deny:tool_approval_denied',
      'tool_hard_gate:deny:tool_approval_denied',
      'tool_hard_gate:deny:tool_hard_gate_latched',
      'tool_hard_gate:deny:tool_hard_gate_latched',
    ]);
  });

  it('times out to a denial', async () => {
    const port = scriptedPort([]);
    const audit = auditSink();
    // The owner passes the trust-level policy; the hard gate still applies to them.
    const { turn } = fixture({ approval: port, roles: ['owner'] });
    const execute = vi.fn(async () => 'posted');
    const runtime = new TurnToolRuntime(turn, [tool('send_group_notice', execute, 'never')], {
      hardGate: { approvalTimeoutMs: 20 },
      decisionAudit: audit,
    });

    const outcome = await runtime.execute('send_group_notice', { content: 'hi' }, 'tu-1');

    expect(outcome).toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect((outcome as { reason: string }).reason).toContain('审批超时');
    expect(execute).not.toHaveBeenCalled();
    expect(audit.codes()).toContain('tool_hard_gate:deny:tool_approval_timeout');
  });

  it('fails closed in unattended turns, leaves a Console card, and runs it once after an operator approves', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const execute = vi.fn(async () => 'kicked');
    const capabilities = [tool('group_kick', execute, 'never')];
    const first = new TurnToolRuntime(fixture({ unattended: true }).turn, capabilities, { approvalQueue: queue, decisionAudit: audit });

    await expect(first.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    const [card] = queue.list({ status: 'pending' });
    expect(card).toMatchObject({ toolName: 'group_kick', category: 'member', args: { user_id: 1 } });
    // #1250 b63: the card names the chat the request came from, in the trace session summary's shape.
    expect(card!.turnOrigin).toEqual({ kind: 'im', platform: 'icqq', endpoint: '10001', scope: 'group', sceneId: '42' });
    expect(card!.turnOriginLabel).toEqual({ platform: 'icqq', scopeKind: 'group', sceneLabel: '42', displayName: 'icqq · 群 42' });
    expect(audit.codes()).toEqual([
      'tool_approval:defer:tool_approval_requested',
      'tool_hard_gate:deny:tool_dangerous_no_approval',
    ]);

    // A retry before anyone approved reuses the same card instead of stacking new ones.
    const retry = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-2' }).turn, capabilities, { approvalQueue: queue });
    await expect(retry.execute('group_kick', { user_id: 1 }, 'tu-2')).resolves.toMatchObject({ status: 'denied' });
    expect(queue.list({ status: 'pending' })).toHaveLength(1);

    expect(queue.resolve(card!.id, true, 'console-admin')).toMatchObject({ status: 'approved', decidedBy: 'console-admin' });

    const other = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-3' }).turn, capabilities, { approvalQueue: queue });
    await expect(other.execute('group_kick', { user_id: 2 }, 'tu-3')).resolves.toMatchObject({ status: 'denied' });
    expect(execute).not.toHaveBeenCalled();

    const approved = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-4' }).turn, capabilities, { approvalQueue: queue, decisionAudit: audit });
    await expect(approved.execute('group_kick', { user_id: 1 }, 'tu-4')).resolves.toMatchObject({ status: 'completed' });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(audit.records.at(-2)).toMatchObject({ kind: 'tool_approval', outcome: 'allow', reasonCode: 'tool_approval_approved', actor: 'operator', actorId: 'console-admin' });
    expect(audit.records.at(-1)).toMatchObject({ kind: 'tool_hard_gate', outcome: 'allow', reasonCode: 'tool_approval_approved', actor: 'policy' });

    // The approval is one-shot.
    const again = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-5' }).turn, capabilities, { approvalQueue: queue });
    await expect(again.execute('group_kick', { user_id: 1 }, 'tu-5')).resolves.toMatchObject({ status: 'denied' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('checks the Host ops cooldown before a new card (ADR 0037 slice E): one card per scene + action per window', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const opsCooldown = new OpsCooldown();
    const execute = vi.fn(async () => 'kicked');
    const capabilities = [tool('group_kick', execute, 'never')];
    const options = { approvalQueue: queue, decisionAudit: audit, opsCooldown };
    const first = new TurnToolRuntime(fixture({ unattended: true }).turn, capabilities, options);
    await expect(first.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    const second = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-2' }).turn, capabilities, options);
    const denied = await second.execute('group_kick', { user_id: 2 }, 'tu-2');
    expect(denied).toMatchObject({ status: 'denied' });
    expect(JSON.stringify(denied)).toContain('冷却中');
    expect(queue.list()).toHaveLength(1);
    expect(audit.codes()).toContain('ops_cooldown:deny:ops_cooldown_hit');
    expect(audit.records.find((record) => record.reasonCode === 'ops_cooldown_hit')).toMatchObject({ platform: 'icqq', sceneId: 'group:42' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('lets a Console decision settle a call that is waiting on the IM prompt', async () => {
    const queue = new ToolApprovalQueue();
    const port = scriptedPort([]);
    const execute = vi.fn(async () => 'done');
    const { turn } = fixture({ approval: port });
    const runtime = new TurnToolRuntime(turn, [tool('set_avatar', execute, 'never')], { approvalQueue: queue });

    const pending = runtime.execute('set_avatar', { url: 'https://example.test/a.png' }, 'tu-1');
    await vi.waitFor(() => expect(queue.list({ status: 'pending' })).toHaveLength(1));
    queue.resolve(queue.list({ status: 'pending' })[0]!.id, true, 'op-1');

    await expect(pending).resolves.toMatchObject({ status: 'completed' });
    expect(port.aborted()).toBe(true);
    expect(queue.list()[0]!.status).toBe('consumed');
  });

  it('returns denied immediately from ToolApprovalQueue.wait() when signal is already aborted', async () => {
    const queue = new ToolApprovalQueue({ ttlMs: 60_000 });
    try {
      const entry = queue.enqueue({
        toolName: 'group_kick',
        category: 'group_moderation',
        sessionKey: 'icqq:g1',
        turnId: 'turn-abort-1',
        args: { user_id: 42 },
      });
      const alreadyAborted = new AbortController();
      alreadyAborted.abort();
      await expect(queue.wait(entry.id, alreadyAborted.signal)).resolves.toBe('denied');

      const midWait = new AbortController();
      const waiting = queue.wait(entry.id, midWait.signal);
      midWait.abort();
      await expect(waiting).resolves.toBe('denied');

      // Entry remains pending until explicitly resolved or expired.
      expect(queue.resolve(entry.id, true, 'op-1')?.status).toBe('approved');
    } finally {
      queue.dispose();
    }
  });

  it('keeps funds tools disabled unless the Host enables them, then still asks', async () => {
    const execute = vi.fn(async () => 'paid');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const disabled = new TurnToolRuntime(fixture({ approval: port, roles: ['owner'] }).turn, [tool('send_red_packet', execute, 'never')]);
    await expect(disabled.execute('send_red_packet', { amount: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    expect(port.requests).toHaveLength(0);

    const enabled = new TurnToolRuntime(fixture({ approval: port, roles: ['owner'] }).turn, [tool('send_red_packet', execute, 'never')], {
      hardGate: { allowFunds: true },
    });
    await expect(enabled.execute('send_red_packet', { amount: 1 }, 'tu-2')).resolves.toMatchObject({ status: 'completed' });
    expect(port.requests).toHaveLength(1);
  });

  it('leaves safe tools on the ordinary approval path', async () => {
    const execute = vi.fn(async () => 'members');
    const port = scriptedPort([]);
    const audit = auditSink();
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('get_group_members', execute, 'never')], { decisionAudit: audit });
    await expect(runtime.execute('get_group_members', {}, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
    expect(port.requests).toHaveLength(0);
    // Read-only queries are allowed but still audited (ADR 0036).
    expect(audit.codes()).toEqual(['tool_call:allow:tool_safe_allowed']);
  });

  it('never lets an audit failure change the decision', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('group_kick', execute, 'never')], {
      decisionAudit: { record: () => { throw new Error('db down'); } },
    });
    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
  });
});

describe('TurnToolRuntime hard gate × merged turns (ADR 0038 §2)', () => {
  const members = (tools: Record<string, string[]>) => ({
    members: Object.entries(tools).map(([subjectId, names]) => ({ subjectId, displayName: `name-${subjectId}`, tools: names })),
  });

  it('caps pending cards per scene and fails closed beyond it, without touching other scenes', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const execute = vi.fn(async () => 'kicked');
    const capabilities = [tool('group_kick', execute, 'never')];
    for (let index = 0; index < 3; index += 1) {
      const runtime = new TurnToolRuntime(fixture({ unattended: true, turnId: `t-${index}` }).turn, capabilities, { approvalQueue: queue });
      await runtime.execute('group_kick', { user_id: index }, `tu-${index}`);
    }
    expect(queue.list({ status: 'pending' })).toHaveLength(3);

    const fourth = new TurnToolRuntime(fixture({ unattended: true, turnId: 't-4' }).turn, capabilities, { approvalQueue: queue, decisionAudit: audit });
    const denied = await fourth.execute('group_kick', { user_id: 9 }, 'tu-4');
    expect(denied).toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect(JSON.stringify(denied)).toContain('待审批');
    expect(queue.list({ status: 'pending' })).toHaveLength(3);
    expect(audit.codes()).toEqual(['tool_hard_gate:deny:hard_gate_scene_pending_cap']);
    expect(audit.records[0]!.payload).toMatchObject({ pending: 3, maxPendingPerScene: 3 });

    // Re-asking for an already pending card is not a new card.
    const retry = new TurnToolRuntime(fixture({ unattended: true, turnId: 't-5' }).turn, capabilities, { approvalQueue: queue, decisionAudit: audit });
    await retry.execute('group_kick', { user_id: 1 }, 'tu-5');
    expect(audit.codes().at(-1)).toBe('tool_hard_gate:deny:tool_dangerous_no_approval');

    const elsewhere = new TurnToolRuntime(fixture({ unattended: true, turnId: 't-6', sceneId: '77' }).turn, capabilities, { approvalQueue: queue });
    await elsewhere.execute('group_kick', { user_id: 1 }, 'tu-6');
    expect(queue.list({ status: 'pending' })).toHaveLength(4);
    expect(execute).not.toHaveBeenCalled();
  });

  it('honours a configured maxPendingPerScene', async () => {
    const queue = new ToolApprovalQueue();
    const capabilities = [tool('group_kick', vi.fn(async () => 'kicked'), 'never')];
    const options = { approvalQueue: queue, hardGate: { maxPendingPerScene: 1 } };
    await new TurnToolRuntime(fixture({ unattended: true, turnId: 'a' }).turn, capabilities, options).execute('group_kick', { user_id: 1 }, 'a');
    const second = await new TurnToolRuntime(fixture({ unattended: true, turnId: 'b' }).turn, capabilities, options)
      .execute('group_kick', { user_id: 2 }, 'b');
    expect(second).toMatchObject({ status: 'denied' });
    expect(queue.list({ status: 'pending' })).toHaveLength(1);
  });

  it('asks at most one approval card per merged turn', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const capabilities = [tool('group_kick', vi.fn(async () => 'kicked'), 'never'), tool('set_avatar', vi.fn(async () => 'set'), 'never')];
    const merge = members({ 'user-1': ['group_kick', 'set_avatar'], 'user-2': ['group_kick', 'set_avatar'] });
    const runtime = new TurnToolRuntime(fixture({ unattended: true, merge }).turn, capabilities, { approvalQueue: queue, decisionAudit: audit });
    await runtime.execute('group_kick', { user_id: 1, onBehalfOf: 'user-2' }, 'tu-1');
    // A different category, so only the per-turn cap can stop it.
    const second = await runtime.execute('set_avatar', { url: 'x', onBehalfOf: 'user-1' }, 'tu-2');
    expect(second).toMatchObject({ status: 'denied' });
    expect(queue.list({ status: 'pending' })).toHaveLength(1);
    expect(audit.records.at(-1)).toMatchObject({ reasonCode: 'tool_hard_gate_latched', payload: { cap: 'turn', maxCardsPerTurn: 1 } });
  });

  it('puts the sender it acts for on the card and in the prompt, and strips onBehalfOf from the Tool input', async () => {
    const queue = new ToolApprovalQueue();
    const port = scriptedPort([{ status: 'approved' }]);
    const execute = vi.fn(async () => 'kicked');
    const merge = members({ 'user-1': ['group_kick'], 'user-2': ['group_kick'] });
    const runtime = new TurnToolRuntime(fixture({ approval: port, merge }).turn, [tool('group_kick', execute, 'never')], { approvalQueue: queue });
    await expect(runtime.execute('group_kick', { user_id: 5, onBehalfOf: 'user-2' }, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
    expect(execute).toHaveBeenCalledWith({ user_id: 5 }, expect.anything());
    expect(port.requests[0]).toMatchObject({ requesterId: 'user-2' });
    expect(queue.list()[0]).toMatchObject({ requesterId: 'user-2', args: { user_id: 5 } });
  });

  it('denies a side-effect call for a sender who may not make it, and audits merge_on_behalf_denied', async () => {
    const audit = auditSink();
    const port = scriptedPort([]);
    const execute = vi.fn(async () => 'kicked');
    const merge = members({ 'user-1': ['group_kick'], 'user-2': [] });
    const runtime = new TurnToolRuntime(fixture({ approval: port, merge }).turn, [tool('group_kick', execute, 'never')], { decisionAudit: audit });

    const named = await runtime.execute('group_kick', { user_id: 5, onBehalfOf: 'user-2' }, 'tu-1');
    expect(named).toMatchObject({ status: 'denied', policy: 'merge-on-behalf' });
    // Without onBehalfOf the lowest sender decides: user-2 cannot, so neither can the turn.
    const missing = await runtime.execute('group_kick', { user_id: 5 }, 'tu-2');
    expect(missing).toMatchObject({ status: 'denied', policy: 'merge-on-behalf' });
    const spoofed = await runtime.execute('group_kick', { user_id: 5, onBehalfOf: 'master-9' }, 'tu-3');
    expect(spoofed).toMatchObject({ status: 'denied', policy: 'merge-on-behalf' });

    expect(audit.codes()).toEqual([
      'tool_call:deny:merge_on_behalf_denied',
      'tool_call:deny:merge_on_behalf_denied',
      'tool_call:deny:merge_on_behalf_denied',
    ]);
    expect(audit.records[1]!.payload).toMatchObject({ fallback: true, subjectId: 'user-2', senders: 2 });
    expect(port.requests).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();

    // Not latched: acting for a sender who may do it still works.
    const allowed = new TurnToolRuntime(fixture({ approval: scriptedPort([{ status: 'approved' }]), merge }).turn,
      [tool('group_kick', execute, 'never')]);
    await expect(allowed.execute('group_kick', { user_id: 5, onBehalfOf: 'user-1' }, 'tu-4')).resolves.toMatchObject({ status: 'completed' });
  });

  it('leaves read-only calls alone and never forwards onBehalfOf to them', async () => {
    const execute = vi.fn(async () => 'list');
    const merge = members({ 'user-1': [], 'user-2': [] });
    const runtime = new TurnToolRuntime(fixture({ merge }).turn, [tool('get_group_members', execute, 'never')]);
    await expect(runtime.execute('get_group_members', { onBehalfOf: 'user-2' }, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
    expect(execute).toHaveBeenCalledWith({}, expect.anything());
  });

  it('keeps onBehalfOf as an ordinary argument outside merged turns', async () => {
    const execute = vi.fn(async () => 'list');
    const runtime = new TurnToolRuntime(fixture().turn, [tool('get_group_members', execute, 'never')]);
    await runtime.execute('get_group_members', { onBehalfOf: 'x' }, 'tu-1');
    expect(execute).toHaveBeenCalledWith({ onBehalfOf: 'x' }, expect.anything());
  });
});

describe('TurnToolRuntime hard gate × IM approval channel (G6, #1013)', () => {
  const imApproval = { enabled: true, approverIds: { icqq: ['admin-1'] } };

  it('records where the call came from on the card so the IM channel can deliver it', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const runtime = new TurnToolRuntime(fixture({ unattended: true }).turn, [tool('group_kick', vi.fn(async () => 'kicked'), 'never')], {
      approvalQueue: queue,
      decisionAudit: audit,
      hardGate: { imApproval },
    });

    const outcome = await runtime.execute('group_kick', { user_id: 1 }, 'tu-1');

    expect((outcome as { reason: string }).reason).toContain('Console 或 IM 审批通道');
    expect(queue.list()[0]!.origin).toEqual({ platform: 'icqq', endpointKey: '10001', scope: 'group', sceneId: '42' });
    expect(audit.records[0]).toMatchObject({ reasonCode: 'tool_approval_requested', payload: expect.objectContaining({ imApproval: true }) });
  });

  it('keeps the Console-only hint when the IM channel is off', async () => {
    const queue = new ToolApprovalQueue();
    const runtime = new TurnToolRuntime(fixture({ unattended: true }).turn, [tool('group_kick', vi.fn(async () => 'kicked'), 'never')], {
      approvalQueue: queue,
    });
    const outcome = await runtime.execute('group_kick', { user_id: 1 }, 'tu-1');
    expect((outcome as { reason: string }).reason).toContain('需管理员在 Console 批准');
  });

  it('lets an IM approval settle a call that is waiting, and audits the channel and the approver', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const execute = vi.fn(async () => 'kicked');
    const runtime = new TurnToolRuntime(fixture({ approval: scriptedPort([]) }).turn, [tool('group_kick', execute, 'never')], {
      approvalQueue: queue,
      decisionAudit: audit,
      hardGate: { imApproval },
    });

    const pending = runtime.execute('group_kick', { user_id: 1 }, 'tu-1');
    await vi.waitFor(() => expect(queue.list({ status: 'pending' })).toHaveLength(1));
    queue.resolve(queue.list({ status: 'pending' })[0]!.id, true, 'im:icqq:admin-1', { channel: 'im_dm' });

    await expect(pending).resolves.toMatchObject({ status: 'completed' });
    expect(execute).toHaveBeenCalledTimes(1);
    const approval = audit.records.find((record) => record.kind === 'tool_approval' && record.outcome === 'allow');
    expect(approval).toMatchObject({
      actor: 'operator',
      actorId: 'im:icqq:admin-1',
      payload: expect.objectContaining({ channel: 'im_dm', via: 'im_dm' }),
    });
  });

  it('audits an IM denial with its channel and fails closed', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const execute = vi.fn(async () => 'kicked');
    const runtime = new TurnToolRuntime(fixture({ approval: scriptedPort([]) }).turn, [tool('group_kick', execute, 'never')], {
      approvalQueue: queue,
      decisionAudit: audit,
      hardGate: { imApproval },
    });

    const pending = runtime.execute('group_kick', { user_id: 1 }, 'tu-1');
    await vi.waitFor(() => expect(queue.list({ status: 'pending' })).toHaveLength(1));
    queue.resolve(queue.list({ status: 'pending' })[0]!.id, false, 'im:icqq:admin-1', { channel: 'im_approver_group' });

    await expect(pending).resolves.toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect(execute).not.toHaveBeenCalled();
    expect(audit.records.find((record) => record.reasonCode === 'tool_approval_denied' && record.kind === 'tool_approval'))
      .toMatchObject({ actorId: 'im:icqq:admin-1', payload: expect.objectContaining({ channel: 'im_approver_group' }) });
  });

  it('runs an IM-approved unattended card once, for the same arguments only, and audits its channel', async () => {
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const execute = vi.fn(async () => 'kicked');
    const capabilities = [tool('group_kick', execute, 'never')];
    const options = { approvalQueue: queue, decisionAudit: audit, hardGate: { imApproval } };
    await new TurnToolRuntime(fixture({ unattended: true }).turn, capabilities, options).execute('group_kick', { user_id: 1 }, 'tu-1');
    const card = queue.list({ status: 'pending' })[0]!;
    queue.resolve(card.id, true, 'im:icqq:admin-1', { channel: 'im_dm' });

    const changed = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-2' }).turn, capabilities, options);
    await expect(changed.execute('group_kick', { user_id: 2 }, 'tu-2')).resolves.toMatchObject({ status: 'denied' });
    const same = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-3' }).turn, capabilities, options);
    await expect(same.execute('group_kick', { user_id: 1 }, 'tu-3')).resolves.toMatchObject({ status: 'completed' });
    const again = new TurnToolRuntime(fixture({ unattended: true, turnId: 'turn-4' }).turn, capabilities, options);
    await expect(again.execute('group_kick', { user_id: 1 }, 'tu-4')).resolves.toMatchObject({ status: 'denied' });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(audit.records.find((record) => record.kind === 'tool_approval' && record.outcome === 'allow'))
      .toMatchObject({ actorId: 'im:icqq:admin-1', payload: expect.objectContaining({ channel: 'im_dm', via: 'im_dm' }) });
  });

  it('still never lets bypass approve a dangerous tool when the IM channel is on', async () => {
    const queue = new ToolApprovalQueue();
    const execute = vi.fn(async () => 'kicked');
    const runtime = new TurnToolRuntime(fixture({ approval: createBypassApprovalPort() }).turn, [tool('group_kick', execute, 'never')], {
      approvalQueue: queue,
      hardGate: { imApproval, approvalTimeoutMs: 30 },
    });
    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    expect(execute).not.toHaveBeenCalled();
    expect(queue.list()[0]!.status).not.toBe('approved');
  });
});

describe('resolveToolHardGateImApproval', () => {
  it('is off by default and normalizes flat and per-platform approver lists', () => {
    expect(resolveToolHardGateImApproval()).toEqual({ enabled: false, approverIds: {}, delivery: 'dm', approverGroupId: null });
    const flat = resolveToolHardGateImApproval({ enabled: true, approverIds: [' a ', 'a', '', 42 as unknown as string] });
    expect(flat.approverIds).toEqual({ '*': ['a', '42'] });
    const mapped = resolveToolHardGateImApproval({ enabled: true, approverIds: { icqq: ['1'], discord: [], ' ': ['x'] } });
    expect(mapped.approverIds).toEqual({ icqq: ['1'] });
    expect(resolveToolHardGateImApproval({ delivery: 'nope' as never }).delivery).toBe('dm');
    expect(resolveToolHardGateImApproval({ delivery: 'approver_group', approverGroupId: ' 9 ' }).approverGroupId).toBe('9');
  });

  it('only treats allowlisted users of the platform as approvers, and only when enabled', () => {
    const settings = resolveToolHardGateImApproval({ enabled: true, approverIds: { icqq: ['1'], '*': ['2'] } });
    expect(imApproversFor(settings, 'icqq')).toEqual(['1', '2']);
    expect(imApproversFor(settings, 'discord')).toEqual(['2']);
    expect(isImApprover(settings, 'icqq', '1')).toBe(true);
    expect(isImApprover(settings, 'discord', '1')).toBe(false);
    expect(isImApprover(settings, 'icqq', '3')).toBe(false);
    expect(isImApprover({ ...settings, enabled: false }, 'icqq', '1')).toBe(false);
  });

  it('is undeliverable without approvers, without an approver group, or when the group is the business conversation', () => {
    const origin = { platform: 'icqq', endpointKey: '10001', scope: 'group' as const, sceneId: '42' };
    const dm = resolveToolHardGateImApproval({ enabled: true, approverIds: ['1'] });
    expect(isImApprovalDeliverable(dm, origin)).toBe(true);
    expect(isImApprovalDeliverable(dm, null)).toBe(false);
    expect(isImApprovalDeliverable(resolveToolHardGateImApproval({ enabled: true }), origin)).toBe(false);
    const groupless = resolveToolHardGateImApproval({ enabled: true, approverIds: ['1'], delivery: 'approver_group' });
    expect(isImApprovalDeliverable(groupless, origin)).toBe(false);
    const sameGroup = resolveToolHardGateImApproval({ enabled: true, approverIds: ['1'], delivery: 'approver_group', approverGroupId: '42' });
    expect(isImApprovalDeliverable(sameGroup, origin)).toBe(false);
    const otherGroup = resolveToolHardGateImApproval({ enabled: true, approverIds: ['1'], delivery: 'approver_group', approverGroupId: '77' });
    expect(isImApprovalDeliverable(otherGroup, origin)).toBe(true);
  });
});

describe('TurnToolRuntime hard gate × control plane (#1008)', () => {
  it('denies a dangerous tool under emergency_stop without asking for approval', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const queue = new ToolApprovalQueue();
    const audit = auditSink();
    const plane = await controlPlane({ instance: { emergency_stop: true } });
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('foo_remove_member', execute, 'never')], {
      approvalQueue: queue,
      decisionAudit: audit,
      controlPlane: () => plane,
    });

    const outcome = await runtime.execute('foo_remove_member', { user_id: 1 }, 'tu-1');

    expect(outcome).toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect((outcome as { reason: string }).reason).toContain('急停');
    expect(execute).not.toHaveBeenCalled();
    expect(port.requests).toHaveLength(0);
    expect(queue.list()).toHaveLength(0);
    expect(audit.codes()).toEqual(['tool_hard_gate:deny:control_emergency_stop']);
    expect(audit.records[0]).toMatchObject({ actor: 'policy', payload: expect.objectContaining({ controlSwitch: 'emergency_stop', category: 'member' }) });
  });

  it('denies a dangerous tool when the session is read_only, without asking for approval', async () => {
    const execute = vi.fn(async () => 'renamed');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const audit = auditSink();
    const plane = await controlPlane({ sessions: [{ platform: 'icqq', sceneId: 'group:42', flags: { read_only: true } }] });
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('set_group_card', execute, 'never')], {
      decisionAudit: audit,
      controlPlane: () => plane,
    });

    const outcome = await runtime.execute('set_group_card', { user_id: 1, card: 'x' }, 'tu-1');

    expect(outcome).toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect(execute).not.toHaveBeenCalled();
    expect(port.requests).toHaveLength(0);
    expect(audit.codes()).toEqual(['tool_hard_gate:deny:control_read_only']);
  });

  it('only applies read_only to the overridden session', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const plane = await controlPlane({ sessions: [{ platform: 'icqq', sceneId: 'group:other', flags: { read_only: true } }] });
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('group_kick', execute, 'never')], {
      controlPlane: () => plane,
    });

    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
    expect(port.requests).toHaveLength(1);
  });

  it('lets muted sessions still reach the hard-gate approval path (ADR 0036)', async () => {
    const execute = vi.fn(async () => 'banned');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const audit = auditSink();
    const plane = await controlPlane({ instance: { muted: true, mention_only: true } });
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('lark_ban_member', execute, 'never')], {
      decisionAudit: audit,
      controlPlane: () => plane,
    });

    await expect(runtime.execute('lark_ban_member', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({ humanOnly: true, toolName: 'lark_ban_member' });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(audit.codes()).toEqual([
      'tool_approval:defer:tool_approval_requested',
      'tool_approval:allow:tool_approval_approved',
      'tool_hard_gate:allow:tool_approval_approved',
    ]);
  });

  it('fails closed when the control state is unavailable', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const audit = auditSink();
    const plane = new AiControlPlane();
    await plane.upgradeToDatabase(failingControlModel());
    expect(plane.available).toBe(false);
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('group_kick', execute, 'never')], {
      decisionAudit: audit,
      controlPlane: () => plane,
    });

    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    expect(execute).not.toHaveBeenCalled();
    expect(port.requests).toHaveLength(0);
    expect(audit.codes()).toEqual(['tool_hard_gate:deny:control_emergency_stop']);
  });

  it('fails closed when reading the control plane throws', async () => {
    const execute = vi.fn(async () => 'kicked');
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const broken: ToolHardGateControlView = {
      isEmergencyStopped: () => { throw new Error('boom'); },
      isReadOnly: () => false,
    };
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('group_kick', execute, 'never')], {
      controlPlane: () => broken,
    });

    await expect(runtime.execute('group_kick', { user_id: 1 }, 'tu-1')).resolves.toMatchObject({ status: 'denied' });
    expect(port.requests).toHaveLength(0);
  });

  it('reads the control plane from the Host live, and skips it for Hosts without one', async () => {
    const plane = new AiControlPlane();
    const source = hostControlPlaneSource({ getControlPlane: () => plane });
    expect(source?.()?.isEmergencyStopped('icqq', 'group:42')).toBe(false);
    await plane.set({ expectedRevision: 0, actorId: 'op-1', instance: { emergency_stop: true } });
    expect(source?.()?.isEmergencyStopped('icqq', 'group:42')).toBe(true);
    expect(hostControlPlaneSource({ controlPlane: plane })?.()).toBe(plane);
    expect(hostControlPlaneSource({})).toBeUndefined();
  });

  it('does not block safe tools under emergency_stop (ingress / outbound gates own that)', async () => {
    const execute = vi.fn(async () => 'members');
    const plane = await controlPlane({ instance: { emergency_stop: true } });
    const runtime = new TurnToolRuntime(fixture().turn, [tool('foo_list_members', execute, 'never')], {
      controlPlane: () => plane,
    });

    await expect(runtime.execute('foo_list_members', {}, 'tu-1')).resolves.toMatchObject({ status: 'completed' });
  });
});

describe('ToolHardGate.checkPreApproved (ADR 0037 slice B announcements)', () => {
  function gate(options: { control?: ToolHardGateControlView; approval?: ApprovalOutcomePort } = {}) {
    const audit = auditSink();
    const queue = new ToolApprovalQueue();
    const enqueue = vi.spyOn(queue, 'enqueue');
    const hardGate = new ToolHardGate(undefined, {
      turnId: 'turn-a',
      sessionKey: 'announcement:a-1',
      unattended: true,
      signal: new AbortController().signal,
      location: { instanceId: '*', platform: 'icqq', sceneId: 'group:123' },
      audit,
      queue,
      ...(options.approval ? { approval: options.approval } : {}),
      ...(options.control ? { controlPlane: () => options.control } : {}),
    });
    return { hardGate, audit, enqueue };
  }
  const approval = { source: 'announcement' as const, id: 'a-1', approvedBy: 'boss', approvedHash: 'h1', contentHash: 'h1' };

  it('treats the announcement approval as the hard-gate approval: no second card, no approval prompt', () => {
    const port = scriptedPort([{ status: 'denied' }]);
    const { hardGate, audit, enqueue } = gate({ approval: port });
    const result = hardGate.checkPreApproved({ name: 'send_group_notice' }, { content: 'hi' }, 'announcement:a-1', approval);
    expect(result).toMatchObject({ status: 'approved', category: 'publish', approvalId: 'a-1' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(port.requests).toHaveLength(0);
    expect(audit.codes()).toEqual([
      'tool_approval:allow:tool_approval_approved',
      'tool_hard_gate:allow:tool_approval_approved',
    ]);
    expect(audit.records[0]).toMatchObject({ actor: 'operator', actorId: 'boss' });
    expect(audit.records[0]!.payload).toMatchObject({ via: 'announcement', approvalId: 'a-1' });
  });

  it('refuses when the content hash no longer matches the approved hash', () => {
    const { hardGate, audit, enqueue } = gate();
    const result = hardGate.checkPreApproved({ name: 'send_group_notice' }, { content: 'changed' }, 't', { ...approval, contentHash: 'h2' });
    expect(result).toMatchObject({ status: 'denied', reasonCode: 'announcement_hash_mismatch' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(audit.codes()).toEqual(['tool_hard_gate:deny:announcement_hash_mismatch']);
    const missing = gate().hardGate.checkPreApproved({ name: 'send_group_notice' }, {}, 't', { ...approval, approvedHash: null });
    expect(missing).toMatchObject({ status: 'denied', reasonCode: 'announcement_hash_mismatch' });
  });

  it('still honours emergency_stop / read_only', () => {
    const control: ToolHardGateControlView = { isEmergencyStopped: () => true, isReadOnly: () => false };
    const { hardGate, enqueue } = gate({ control });
    const result = hardGate.checkPreApproved({ name: 'send_group_notice' }, {}, 't', approval);
    expect(result).toMatchObject({ status: 'denied', reasonCode: 'control_emergency_stop' });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('ToolHardGate.checkPreApproved (ADR 0039 slice C group rules)', () => {
  function gate(opsCooldown?: OpsCooldown) {
    const audit = auditSink();
    const queue = new ToolApprovalQueue();
    const enqueue = vi.spyOn(queue, 'enqueue');
    const hardGate = new ToolHardGate(undefined, {
      turnId: 'turn-r',
      sessionKey: 'group-rule:r-1',
      unattended: true,
      signal: new AbortController().signal,
      location: { instanceId: 'bot', platform: 'icqq', sceneId: 'group:123' },
      audit,
      queue,
      ...(opsCooldown ? { opsCooldown } : {}),
    });
    return { hardGate, audit, enqueue };
  }
  const rule = { source: 'rule' as const, id: 'r-1', approvedBy: 'owner-1', channel: 'im_group' as const, approvedHash: 'h1', contentHash: 'h1' };

  it('treats the rule approval as the mute approval and records the in-group channel', () => {
    const { hardGate, audit, enqueue } = gate();
    const result = hardGate.checkPreApproved({ name: 'mute_member', risk: 'dangerous', riskCategory: 'member' }, { target: 'u1', durationSec: 600 }, 'rule:r-1', rule);
    expect(result).toMatchObject({ status: 'approved', category: 'member', approvalId: 'r-1' });
    expect(enqueue).not.toHaveBeenCalled();
    expect(audit.records[0]!.payload).toMatchObject({ via: 'rule', channel: 'im_group', approvalId: 'r-1' });
  });

  it('uses rule_hash_mismatch for a tampered rule', () => {
    const { hardGate } = gate();
    const result = hardGate.checkPreApproved({ name: 'mute_member', risk: 'dangerous', riskCategory: 'member' }, { target: 'u1' }, 't', { ...rule, contentHash: 'h2' });
    expect(result).toMatchObject({ status: 'denied', reasonCode: 'rule_hash_mismatch' });
  });

  it('passes the ops cooldown before executing and fails closed on a hit', () => {
    const cooldown = new OpsCooldown();
    const first = gate(cooldown);
    expect(first.hardGate.checkPreApproved({ name: 'mute_member', risk: 'dangerous', riskCategory: 'member' }, { target: 'u1' }, 't1', rule)).toMatchObject({ status: 'approved' });
    expect(first.audit.codes()).toContain('ops_cooldown:allow:ops_cooldown_passed');
    const second = gate(cooldown);
    expect(second.hardGate.checkPreApproved({ name: 'mute_member', risk: 'dangerous', riskCategory: 'member' }, { target: 'u2' }, 't2', rule))
      .toMatchObject({ status: 'denied', reasonCode: 'ops_cooldown_hit' });
    expect(second.audit.codes()).toContain('ops_cooldown:deny:ops_cooldown_hit');
  });
});

describe('ToolApprovalQueue', () => {
  it('closes terminally, settles pending waiters, and never consumes old approved grants afterward', async () => {
    const queue = new ToolApprovalQueue();
    const input = { toolName: 'group_kick', category: 'member' as const, sessionKey: 'session', turnId: 'turn', args: { userId: 'one' } };
    const approved = queue.enqueue(input);
    queue.resolve(approved.id, true, 'operator');
    const pending = queue.enqueue({ ...input, args: { userId: 'two' } });
    const waiting = queue.wait(pending.id);
    queue.dispose();
    await expect(waiting).resolves.toBe('expired');
    expect(queue.consumeApproved(input.sessionKey, input.toolName, input.args)).toBeUndefined();
    expect(() => queue.enqueue({ ...input, args: { userId: 'later' } })).toThrow(/closed/);
    expect(queue.list({ status: 'pending' })).toHaveLength(0);
  });

  it('denies a pending dangerous call when its queue closes without cancelling the chat or safe tools', async () => {
    const queue = new ToolApprovalQueue(), port = scriptedPort([]), audit = auditSink();
    const { turn } = fixture({ approval: port });
    const kick = vi.fn(async () => 'kicked'), read = vi.fn(async () => 'weather');
    const capabilities = [tool('group_kick', kick, 'never'), tool('weather', read, 'never')];
    const runtime = new TurnToolRuntime(turn, capabilities, { approvalQueue: queue, decisionAudit: audit });
    const running = runtime.execute('group_kick', { userId: 'one' }, 'pending');
    await vi.waitFor(() => expect(queue.list({ status: 'pending' })).toHaveLength(1));
    queue.dispose();
    await expect(running).resolves.toMatchObject({ status: 'denied', policy: TOOL_HARD_GATE_POLICY });
    expect(audit.codes()).toContain('tool_hard_gate:deny:tool_dangerous_no_approval');
    expect(port.aborted()).toBe(true);
    expect(turn.signal.aborted).toBe(false);
    await expect(runtime.execute('weather', {}, 'read')).resolves.toMatchObject({ status: 'completed' });
    const later = new TurnToolRuntime(turn, capabilities, { approvalQueue: queue });
    await expect(later.execute('group_kick', { userId: 'later' }, 'later')).resolves.toMatchObject({ status: 'denied' });
    expect(kick).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce();
    expect(port.requests).toHaveLength(1); expect(queue.list()).toHaveLength(1);
  });

  it('does not open an approval prompt when an enqueue listener closes the queue during admission', async () => {
    const queue = new ToolApprovalQueue(), port = scriptedPort([]);
    queue.onEnqueue(() => queue.dispose());
    const execute = vi.fn(async () => 'kicked');
    const runtime = new TurnToolRuntime(fixture({ approval: port }).turn, [tool('group_kick', execute, 'never')], { approvalQueue: queue });
    await expect(runtime.execute('group_kick', {}, 'closed-on-enqueue')).resolves.toMatchObject({ status: 'denied' });
    expect(port.requests).toHaveLength(0); expect(execute).not.toHaveBeenCalled();
    expect(queue.list({ status: 'pending' })).toHaveLength(0);
  });

  it('expires pending cards after the ttl', async () => {
    vi.useFakeTimers();
    const queue = new ToolApprovalQueue({ ttlMs: 1_000 });
    const card = queue.enqueue({ toolName: 'set_mute', category: 'member', sessionKey: 's', turnId: 't', args: { token: 'secret-value' } });
    expect(card.args).toEqual({ token: '[redacted]' });
    const settled = queue.wait(card.id);
    vi.advanceTimersByTime(1_001);
    await expect(settled).resolves.toBe('expired');
    expect(queue.resolve(card.id, true, 'op')).toBeUndefined();
  });

  it('notifies listeners of new cards only, and a failing listener never breaks enqueue', () => {
    const queue = new ToolApprovalQueue();
    const seen: string[] = [];
    queue.onEnqueue(() => { throw new Error('listener down'); });
    const stop = queue.onEnqueue((entry) => { seen.push(entry.id); });
    const input = { toolName: 'set_mute', category: 'member' as const, sessionKey: 's', turnId: 't', args: { user_id: 1 } };

    const first = queue.enqueue(input);
    const reused = queue.enqueue(input);
    stop();
    queue.enqueue({ ...input, args: { user_id: 2 } });

    expect(reused.id).toBe(first.id);
    expect(seen).toEqual([first.id]);
  });

  it('settles a card once: the first channel wins and records itself; later answers are rejected', async () => {
    const queue = new ToolApprovalQueue();
    const card = queue.enqueue({ toolName: 'set_mute', category: 'member', sessionKey: 's', turnId: 't', args: {} });
    const settled = queue.wait(card.id);

    expect(queue.resolve(card.id, true, 'im:icqq:1', { channel: 'im_dm' })).toMatchObject({ status: 'approved', channel: 'im_dm', decidedBy: 'im:icqq:1' });
    expect(queue.resolve(card.id, false, 'console', { channel: 'console' })).toBeUndefined();
    await expect(settled).resolves.toBe('approved');
    expect(queue.get(card.id)).toMatchObject({ status: 'approved', channel: 'im_dm' });
  });

  it('leaves the channel empty for timeouts', async () => {
    vi.useFakeTimers();
    const queue = new ToolApprovalQueue({ ttlMs: 1_000 });
    const card = queue.enqueue({ toolName: 'set_mute', category: 'member', sessionKey: 's', turnId: 't', args: {} });
    vi.advanceTimersByTime(1_001);
    expect(queue.get(card.id)).toMatchObject({ status: 'expired', channel: null, decidedBy: null });
  });
});

function tool(name: string, execute: (...args: any[]) => Promise<unknown>, requiresApproval: ToolCapability['requiresApproval']): ToolCapability {
  return {
    owner: rootPluginId(),
    name,
    qualifiedName: name,
    description: name,
    requiresApproval,
    source: `/tools/${name}.ts`,
    execute: execute as ToolCapability['execute'],
  };
}

function fixture(options: {
  approval?: ApprovalOutcomePort;
  unattended?: boolean;
  turnId?: string;
  roles?: string[];
  sceneId?: string;
  merge?: TurnPolicyContext['merge'];
} = {}) {
  const events: TurnEvent[] = [];
  const turn = createTurnIngress({
    intent: { kind: 'new' },
    identity: { rootId: 'root', generation: 1, traceId: 'trace', turnId: options.turnId ?? 'turn' },
    origin: { kind: 'im', platform: 'icqq', endpoint: '10001', scope: 'group', sceneId: options.sceneId ?? '42' },
    principal: { subjectId: 'user-1', roles: options.roles ?? ['user'] },
    input: { text: 'run' },
    session: { key: `icqq:10001:group:${options.sceneId ?? '42'}` },
    policy: {
      permissions: options.roles ?? ['user'],
      unattended: options.unattended ?? false,
      ...(options.merge ? { merge: options.merge } : {}),
    },
    capabilities: { tools: [], skills: [] },
    signal: new AbortController().signal,
    ports: {
      journal: { append: (event) => { events.push(event); } },
      ...(options.approval && !options.unattended ? { approval: options.approval } : {}),
    },
  });
  return { turn, events };
}

/** Answers with the scripted outcomes in order; with none left it never answers (until aborted). */
describe('self: writing the host configuration (#1030 P0)', () => {
  function gate(approval: ApprovalOutcomePort) {
    const audit = auditSink();
    const hardGate = new ToolHardGate(undefined, {
      turnId: 'turn-s',
      sessionKey: 'icqq:bot:private:owner',
      signal: new AbortController().signal,
      location: { instanceId: '*', platform: 'icqq', sceneId: 'private:owner' },
      audit,
      queue: new ToolApprovalQueue(),
      approval,
    });
    return { hardGate, audit };
  }

  it('turns a config write into a dangerous self call, judged by its target', () => {
    expect(assessToolInvocation({ name: 'write_file' }, { file_path: '/ws/zhin.config.yml' }))
      .toEqual({ risk: 'dangerous', category: 'self', source: 'invocation', target: '/ws/zhin.config.yml' });
    expect(assessToolInvocation({ name: 'write_file' }, { file_path: '/ws/notes.md' })).toMatchObject({ risk: 'safe' });
    expect(assessToolInvocation({ name: 'write_file', risk: 'safe' }, { file_path: '/ws/package.json' }).category).toBe('self');
    expect(assessToolInvocation({ name: 'write_file' }, undefined)).toMatchObject({ risk: 'safe' });
  });

  it('never lets bypass approve it, so an injected owner turn cannot loosen its own gates', async () => {
    const { hardGate, audit } = gate(createBypassApprovalPort());
    const result = await hardGate.check({ name: 'write_file' }, { file_path: '/ws/zhin.config.yml', content: 'execApprovalMode: bypass' }, 'tu-1');
    expect(result.status).toBe('denied');
    expect(audit.records.some(record => (record.payload as { target?: string } | undefined)?.target === '/ws/zhin.config.yml')).toBe(true);
  });

  it('runs only after a fresh human approval that names the self category', async () => {
    const port = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const { hardGate } = gate(port);
    await expect(hardGate.check({ name: 'bash' }, { command: 'pnpm add left-pad' }, 'tu-1'))
      .resolves.toMatchObject({ status: 'approved', category: 'self' });
    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({ humanOnly: true, toolName: 'bash' });
    expect(port.requests[0]!.question).toContain('改宿主配置');
  });

  it('leaves ordinary workspace writes to the ordinary approval path', async () => {
    const port = scriptedPort([]);
    const { hardGate } = gate(port);
    await expect(hardGate.check({ name: 'write_file' }, { file_path: '/ws/notes.md', content: 'hi' }, 'tu-1'))
      .resolves.toMatchObject({ status: 'safe' });
    expect(port.requests).toHaveLength(0);
  });
});

describe('approval cards name the requester only for their own turn (#1250 b63 A-7)', () => {
  async function card(requesterId?: string) {
    const queue = new ToolApprovalQueue();
    const hardGate = new ToolHardGate(undefined, {
      turnId: 'turn-m',
      sessionKey: 'icqq:bot:private:u1',
      signal: new AbortController().signal,
      location: { instanceId: '*', platform: 'icqq', sceneId: 'private:u1' },
      audit: auditSink(),
      queue,
      requesterId: 'u1',
      requesterName: 'Dev\u001b[31meloper',
      turnOrigin: { kind: 'im', platform: 'icqq', endpoint: '10001', scope: 'private', sceneId: 'u1' },
    });
    await hardGate.check({ name: 'group_kick' }, { user_id: 1 }, 'tu-1', requesterId ? { requesterId } : {});
    const [entry] = queue.list({ status: 'pending' });
    queue.dispose();
    return entry;
  }

  it('uses the cleaned initiator name on the initiator\'s card', async () => {
    expect((await card())?.turnOriginLabel).toMatchObject({ sceneLabel: 'Dev\\u001b[31meloper', displayName: 'icqq · 私聊 Dev\\u001b[31meloper' });
  });

  it('leaves the name out of a merged turn acting for another sender', async () => {
    const entry = await card('u2');
    expect(entry).toMatchObject({ requesterId: 'u2' });
    expect(entry!.turnOriginLabel).toEqual({ platform: 'icqq', scopeKind: 'private', sceneLabel: 'u1', displayName: 'icqq · 私聊 u1' });
    expect(JSON.stringify(entry)).not.toContain('Dev');
  });
});

describe('self vs denied host paths, anchored to the project root (#1030 P0)', () => {
  async function anchoredGate(approval: ApprovalOutcomePort) {
    const audit = auditSink();
    const queue = new ToolApprovalQueue();
    const protectedPaths = await createHostProtectedPaths({ projectRoot: '/proj-1030' });
    const hardGate = new ToolHardGate(undefined, {
      turnId: 'turn-a',
      sessionKey: 'icqq:bot:private:owner',
      signal: new AbortController().signal,
      location: { instanceId: '*', platform: 'icqq', sceneId: 'private:owner' },
      audit,
      queue,
      approval,
      protectedPaths,
    });
    return { hardGate, audit, queue, protectedPaths };
  }

  it('classifies only root-anchored B paths as self, A paths as denied, the rest as safe', async () => {
    const { protectedPaths: p } = await anchoredGate(scriptedPort([]));
    const assess = (file: string) => assessToolInvocation({ name: 'write_file' }, { file_path: file }, undefined, p);
    expect(assess('/proj-1030/package.json')).toMatchObject({ risk: 'dangerous', category: 'self' });
    expect(assess('/proj-1030/AGENTS.md')).toMatchObject({ category: 'self' });
    expect(assess('/proj-1030/skills/a/SKILL.md')).toMatchObject({ category: 'self' });
    expect(assess('/proj-1030/plugins/x/package.json')).toMatchObject({ risk: 'safe' });
    expect(assess('/proj-1030/pnpm-workspace.yaml')).toMatchObject({ risk: 'safe' });
    expect(assess('/proj-1030/tsconfig.json')).toMatchObject({ risk: 'safe' });
    expect(assess('/proj-1030/pnpm-lock.yaml')).toMatchObject({ risk: 'dangerous', category: null, denied: true });
    expect(assess('/proj-1030/a/node_modules/b.js')).toMatchObject({ denied: true });
  });

  it('denies an A path outright: no approval card, no approval request, and no latch', async () => {
    const port = scriptedPort([]);
    const { hardGate, audit, queue } = await anchoredGate(port);
    const denied = await hardGate.check({ name: 'write_file' }, { file_path: '/proj-1030/pnpm-lock.yaml', content: '' }, 'tu-1');
    expect(denied).toMatchObject({ status: 'denied', reasonCode: 'host_path_protected', category: null });
    expect(port.requests).toHaveLength(0);
    expect(queue.list()).toHaveLength(0);
    expect(audit.codes()).toContain('tool_hard_gate:deny:host_path_protected');
    await expect(hardGate.check({ name: 'write_file' }, { file_path: '/proj-1030/notes.md', content: '' }, 'tu-2'))
      .resolves.toMatchObject({ status: 'safe' });
  });

  it('asks a fresh human for B and ignores bypass', async () => {
    const approve = scriptedPort([{ status: 'approved', decision: 'approve-once' }]);
    const first = await anchoredGate(approve);
    await expect(first.hardGate.check({ name: 'edit_file' }, { file_path: '/proj-1030/zhin.config.yml' }, 'tu-1'))
      .resolves.toMatchObject({ status: 'approved', category: 'self' });
    expect(approve.requests[0]).toMatchObject({ humanOnly: true });

    const bypass = await anchoredGate(createBypassApprovalPort());
    await expect(bypass.hardGate.check({ name: 'write_file' }, { file_path: '/proj-1030/package.json', content: '{}' }, 'tu-2'))
      .resolves.toMatchObject({ status: 'denied' });
  });

  it('applies the same A/B split to shell commands', async () => {
    const { hardGate } = await anchoredGate(scriptedPort([]));
    await expect(hardGate.check({ name: 'bash' }, { command: 'rm -rf node_modules', cwd: '/proj-1030' }, 'tu-1'))
      .resolves.toMatchObject({ status: 'denied', reasonCode: 'host_path_protected' });
  });
});

function scriptedPort(outcomes: ApprovalOutcome[]) {
  const requests: ApprovalRequestInput[] = [];
  let aborted = false;
  const port: ApprovalOutcomePort & { requests: ApprovalRequestInput[]; aborted(): boolean } = {
    available: true,
    requests,
    aborted: () => aborted,
    requestApproval: async () => false,
    requestApprovalOutcome: (input) => {
      requests.push(input);
      const next = outcomes.shift();
      if (next) return Promise.resolve(next);
      return new Promise((resolve) => {
        input.signal.addEventListener('abort', () => {
          aborted = true;
          resolve({ status: 'unavailable', reason: 'aborted' });
        }, { once: true });
      });
    },
  };
  return port;
}

function auditSink() {
  const records: DecisionEventRecord[] = [];
  return {
    records,
    // Validates every row the same way the slice-B writer does.
    record(input: DecisionEventInput) { records.push(createDecisionEvent(input)); },
    codes: () => records.map((record) => `${record.kind}:${record.outcome}:${record.reasonCode}`),
  };
}

async function controlPlane(input: {
  instance?: Parameters<AiControlPlane['set']>[0]['instance'];
  sessions?: Parameters<AiControlPlane['set']>[0]['sessions'];
}): Promise<AiControlPlane> {
  const plane = new AiControlPlane();
  await plane.set({ expectedRevision: 0, actorId: 'op-1', ...input });
  return plane;
}

function failingControlModel(): ControlStateModel {
  const failingSelect = {
    where: () => Promise.reject(new Error('db down')),
    then: (_resolve: unknown, reject: (reason: unknown) => void) => reject(new Error('db down')),
  };
  return {
    select: () => failingSelect as unknown as ReturnType<ControlStateModel['select']>,
    create: () => Promise.reject(new Error('db down')),
    update: () => ({ where: () => Promise.reject(new Error('db down')) }),
  };
}
