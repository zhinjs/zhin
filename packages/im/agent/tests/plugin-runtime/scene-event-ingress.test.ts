import { describe, expect, it, vi } from 'vitest';
import type { ConversationRef } from '@zhin.js/kernel';
import { SceneEventIngress, type SceneWakeBatch } from '../../src/plugin-runtime/ingress/scene-event-ingress.js';
import { createRuntimeTurnRequest } from '../../src/plugin-runtime/ingress/request.js';
import { createTurnIngress, type TurnRequest } from '../../src/turn/turn-ingress.js';

function makeConversation(): ConversationRef {
  return Object.freeze({
    endpoint: Object.freeze({ id: 'icqq' as never }),
    kind: 'group' as const,
    id: 'group-100',
  });
}

function makeBatch(conversation: ConversationRef): SceneWakeBatch {
  return {
    key: 'icqq:group-100',
    conversation,
    throughSequence: 12,
    items: [
      {
        conversation,
        sequence: 12,
        endpointId: '10000',
        selfIds: ['10000'],
        event: {
          type: 'member.joined',
          conversation,
          timestamp: Date.now(),
          member: { id: '20001', name: 'Alice' },
        } as never,
      },
    ],
  };
}

function makeReader(conversation: ConversationRef) {
  return {
    listBetween: vi.fn(async () => [
      {
        sequence: 12,
        event: {
          type: 'member.joined',
          conversation,
          timestamp: Date.now(),
          member: { id: '20001', name: 'Alice' },
        },
      },
    ]),
  } as never;
}

function toTurnIngress(request: TurnRequest) {
  return createTurnIngress({
    ...request,
    identity: {
      rootId: 'root:test',
      generation: 1,
      traceId: request.identity.traceId,
      turnId: request.identity.turnId,
    },
    capabilities: { tools: [], skills: [] },
    ports: {
      ...request.ports,
      journal: { append: () => undefined },
    },
  });
}

describe('SceneEventIngress unattended TurnIngress regression', () => {
  it('constructs a valid unattended TurnIngress without interactive ports and delivers completed output', async () => {
    const conversation = makeConversation();
    const deliver = vi.fn(async () => ({ status: 'sent' as const, messageId: 'msg-1' }));
    const onSpoke = vi.fn();
    let validatedTurn: ReturnType<typeof createTurnIngress> | undefined;

    const ingress = new SceneEventIngress({
      projectRoot: '/workspace',
      triggerConfig: () => ({ enabled: true }),
      accessConfig: () => undefined,
      reader: () => makeReader(conversation),
      sessions: () => undefined,
      deliver,
      executeTurn: async (request) => {
        validatedTurn = toTurnIngress(request);
        return {
          status: 'completed',
          output: [{ type: 'text', content: '欢迎 Alice 加入群聊！' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      },
      timeoutMs: () => 5_000,
      onSpoke,
    });

    const result = await ingress.wakeScene(makeBatch(conversation));

    expect(result).toEqual({ kind: 'woke', status: 'completed', lines: 1 });
    expect(validatedTurn).toBeDefined();
    expect(validatedTurn?.policy.unattended).toBe(true);
    expect(validatedTurn?.ports.reply).toBeUndefined();
    expect(validatedTurn?.ports.approval).toBeUndefined();
    expect(validatedTurn?.ports.question).toBeUndefined();
    expect(validatedTurn?.ports.delivery).toBeDefined();
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith(conversation, [{ type: 'text', content: '欢迎 Alice 加入群聊！' }]);
    expect(onSpoke).toHaveBeenCalledWith('icqq:group-100');
  });

  it('does not double-deliver when the turn already delivered via ports.delivery', async () => {
    const conversation = makeConversation();
    const deliver = vi.fn(async () => ({ status: 'sent' as const, messageId: 'msg-2' }));
    const onSpoke = vi.fn();

    const ingress = new SceneEventIngress({
      projectRoot: '/workspace',
      triggerConfig: () => ({ enabled: true }),
      accessConfig: () => undefined,
      reader: () => makeReader(conversation),
      sessions: () => undefined,
      deliver,
      executeTurn: async (request) => {
        const turn = toTurnIngress(request);
        await turn.ports.delivery!.deliver({
          intentId: 'intent-1',
          parentTurnId: turn.identity.turnId,
          target: { conversation: 'origin' },
          output: [{ type: 'text', content: '欢迎！' }],
        }, turn.signal);
        return {
          status: 'completed',
          output: [{ type: 'text', content: '欢迎！' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      },
      timeoutMs: () => 5_000,
      onSpoke,
    });

    const result = await ingress.wakeScene(makeBatch(conversation));

    expect(result).toEqual({ kind: 'woke', status: 'completed', lines: 1 });
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(onSpoke).toHaveBeenCalledTimes(1);
  });

  it('respects outbound control plane blocks on unattended scene delivery', async () => {
    const conversation = makeConversation();
    const deliver = vi.fn(async () => ({ status: 'sent' as const, messageId: 'msg-3' }));
    const onSpoke = vi.fn();

    const ingress = new SceneEventIngress({
      projectRoot: '/workspace',
      triggerConfig: () => ({ enabled: true }),
      accessConfig: () => undefined,
      reader: () => makeReader(conversation),
      sessions: () => undefined,
      controlPlane: () => ({
        gate: () => ({
          blocked: true,
          level: 'conversation',
          switch: 'muted',
          outcome: 'deny',
          reasonCode: 'control_muted',
        }),
        outboundGate: () => ({ blocked: false }),
      }) as never,
      deliver,
      executeTurn: async (request) => {
        toTurnIngress(request);
        return {
          status: 'completed',
          output: [{ type: 'text', content: 'should be blocked' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      },
      timeoutMs: () => 5_000,
      onSpoke,
    });

    const outboundBlockedIngress = new SceneEventIngress({
      projectRoot: '/workspace',
      triggerConfig: () => ({ enabled: true }),
      accessConfig: () => undefined,
      reader: () => makeReader(conversation),
      sessions: () => undefined,
      controlPlane: () => ({
        gate: () => ({ blocked: false }),
        outboundGate: () => ({
          blocked: true,
          level: 'conversation',
          switch: 'muted',
          outcome: 'deny',
          reasonCode: 'control_muted',
        }),
      }) as never,
      deliver,
      executeTurn: async (request) => {
        toTurnIngress(request);
        return {
          status: 'completed',
          output: [{ type: 'text', content: 'should be blocked at outbound' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      },
      timeoutMs: () => 5_000,
      onSpoke,
    });

    expect((await ingress.wakeScene(makeBatch(conversation))).kind).toBe('skipped');
    const result = await outboundBlockedIngress.wakeScene(makeBatch(conversation));
    expect(result).toEqual({ kind: 'woke', status: 'completed', lines: 1 });
    expect(deliver).not.toHaveBeenCalled();
    expect(onSpoke).not.toHaveBeenCalled();
  });

  it('strips interactive ports in createRuntimeTurnRequest when access policy is unattended', () => {
    const conversation = makeConversation();
    const deliveryPort = {
      deliver: vi.fn(async () => ({ status: 'sent' as const })),
    };
    const request = createRuntimeTurnRequest(
      {
        message: {
          id: 'm1',
          conversation,
          sender: { id: 'u1', name: 'Alice' },
          content: 'hi',
          raw: 'hi',
          timestamp: Date.now(),
          metadata: {},
        } as never,
        text: 'hi',
        roles: ['user'],
      },
      {
        traceId: 'trace-1',
        turnId: 'turn-1',
        intent: { kind: 'new' },
        sessionKey: 'scene-task:v1:icqq:10000:group:group-100',
        projectRoot: '/workspace',
        workspaceRoot: '/workspace',
        signal: new AbortController().signal,
        access: {
          origin: { kind: 'im', conversation, platform: 'icqq', endpoint: '10000', scope: 'group', sceneId: 'group-100' },
          principal: { subjectId: 'u1', roles: ['user'] },
          policy: { permissions: ['user'], unattended: true },
        },
        ports: {
          reply: { send: vi.fn(async () => ({ status: 'sent' as const })) },
          approval: { request: vi.fn() } as never,
          question: { ask: vi.fn() } as never,
          delivery: deliveryPort,
        },
      },
    );

    const turn = toTurnIngress(request);
    expect(turn.policy.unattended).toBe(true);
    expect(turn.ports.reply).toBeUndefined();
    expect(turn.ports.approval).toBeUndefined();
    expect(turn.ports.question).toBeUndefined();
    expect(turn.ports.delivery).toBe(deliveryPort);
  });
});
