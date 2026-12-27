import { RuntimeMessage } from '../../../../../core/src/plugin-runtime/im/contracts.js';
import { describe, expect, it, vi } from 'vitest';
import { AiControlPlane, DecisionEventLog } from '@zhin.js/agent';
import { ToolApprovalQueue, resolveToolHardGateImApproval } from '@zhin.js/agent/security';
import { rootPluginId, type RuntimeSnapshot, type SnapshotLease } from '@zhin.js/kernel';
import { AgentTurnIngressRoute } from '@zhin.js/agent/runtime';
import { ImToolApprovalChannel } from '@zhin.js/agent/runtime';

const endpoint = { adapter: 'root', id: 'root\u0000zhin.adapter\u0000fixture' };
const BUSINESS_GROUP = 'g42';

function harness() {
  const queue = new ToolApprovalQueue();
  const toolApprovalIm = new ImToolApprovalChannel({
    queue,
    settings: () => resolveToolHardGateImApproval({ enabled: true, approverIds: { fixture: ['admin-1'] } }),
    send: async () => undefined,
  });
  const card = queue.enqueue({
    toolName: 'group_kick',
    category: 'member',
    sessionKey: `fixture:bot:group:${BUSINESS_GROUP}`,
    turnId: 'turn-1',
    args: { user_id: 9 },
    origin: { platform: 'fixture', endpointKey: 'bot', scope: 'group', sceneId: BUSINESS_GROUP },
  });
  const snapshot = { root: rootPluginId(), resources: new Map(), tree: new Map(), projections: new Map(), capabilities: new Map() } as unknown as RuntimeSnapshot;
  const executeLeased = vi.fn(async () => ({ status: 'completed', output: [] }));
  const observeInbound = vi.fn(async () => ({ blocked: null }));
  // The IM runtime's lease for the message: the route runs only on a lease the Root's store issued.
  const lease = { value: snapshot, active: true } as unknown as SnapshotLease;
  const route = new AgentTurnIngressRoute({
    projectRoot: process.cwd(),
    runtime: { executeLeased, ownsLease: (candidate: SnapshotLease) => candidate === lease } as never,
    im: { createInteraction: () => ({ ask: vi.fn() }) } as never,
    ingress: { read: async () => ({ agents: [], tools: [] }) } as never,
    agent: {
      service: {
        getBindingRegistry: () => ({ requireZhinBinding: () => ({ name: 'zhin', providerAlias: 'fixture', model: 'fixture' }) }),
        getAccessConfig: () => ({}), getTriggerConfig: () => ({ enabled: true }),
        getAgentConfig: () => ({}),
      },
      agent: {
        getControlPlane: () => new AiControlPlane(),
        getDecisionEvents: () => new DecisionEventLog(),
        getUserProfiles: () => ({ sessions: { observeInbound } }),
        ownerApprovals: { handleCommand: () => null },
      },
    } as never,
    toolApprovalIm,
  });
  const send = async (conversation: { kind: 'private' | 'group'; id: string }, senderId: string, content: string) => {
    const reply = vi.fn(async () => ({ status: 'sent' as const }));
    const message = new RuntimeMessage(
      {
        conversation: { endpoint, ...conversation },
        content: content,
        sender: { id: senderId },
        metadata: {},
        segments: [],
        endpointId: 'bot',
        mentioned: false,
      },
      {
        generation: 1,
        reply: reply,
        clientAdapter: 'fixture',
        presentation: { commands: { prefix: '/' } },
      },
    );
    const handled = await route.route(message, lease, rootPluginId(), undefined);
    return { handled, reply };
  };
  return { queue, card, send, executeLeased };
}

describe('hard-gate IM approval commands at IM ingress (G6, #1013)', () => {
  it('settles a card from an allowlisted approver private chat without starting an Agent turn', async () => {
    const flow = harness();

    const { handled, reply } = await flow.send({ kind: 'private', id: 'admin-1' }, 'admin-1', `/approve ${flow.card.id}`);

    expect(handled).toBe(true);
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('已批准'));
    expect(flow.queue.get(flow.card.id)).toMatchObject({ status: 'approved', channel: 'im_dm', decidedBy: 'im:fixture:admin-1' });
    expect(flow.executeLeased).not.toHaveBeenCalled();
  });

  it('does not settle a card from the business group, even when an approver says it', async () => {
    const flow = harness();

    const { handled, reply } = await flow.send({ kind: 'group', id: BUSINESS_GROUP }, 'admin-1', `/approve ${flow.card.id}`);

    expect(handled).toBe(true);
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('私聊'));
    expect(flow.queue.get(flow.card.id)?.status).toBe('pending');
    expect(flow.executeLeased).not.toHaveBeenCalled();
  });

  it('does not treat plain agreement in the business group as an approval', async () => {
    const flow = harness();
    await flow.send({ kind: 'group', id: BUSINESS_GROUP }, 'admin-1', '同意');
    await flow.send({ kind: 'group', id: BUSINESS_GROUP }, 'admin-1', `批准 ${flow.card.id}`);
    expect(flow.queue.get(flow.card.id)?.status).toBe('pending');
  });

  it('refuses a private-chat command from someone who is not an approver', async () => {
    const flow = harness();
    const { reply } = await flow.send({ kind: 'private', id: 'member-7' }, 'member-7', `/deny ${flow.card.id}`);
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('不在'));
    expect(flow.queue.get(flow.card.id)?.status).toBe('pending');
  });
});
