import { describe, expect, it } from 'vitest';
import { createUserMessage, type AgentMessage } from '@zhin.js/ai';
import {
  AGENT_TURN_CONTINUATION_TABLE,
  DatabaseContinuationPersistenceAdapter,
  InMemoryContinuationPersistenceAdapter,
  TurnContinuationStore,
  computeSuspensionPayloadHash,
  createCheckpointContinuationBridge,
  matchInboundContinuation,
} from '../../src/suspension/index.js';
import {
  DatabaseTurnCheckpointStorage,
  TurnCheckpointStore,
} from '../../src/turn/turn-checkpoint-store.js';

function createClock(initial = 1_000_000) {
  let current = initial;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
      return current;
    },
    set: (ms: number) => {
      current = ms;
      return current;
    },
  };
}

function createSampleCheckpointMessages(ts: number): AgentMessage[] {
  return [
    createUserMessage('执行部署并等待确认'),
    {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: 'tc_build',
          name: 'run_build',
          arguments: { target: 'prod' },
        },
      ],
      api: 'fixture',
      provider: 'fixture',
      model: 'm',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'toolUse',
      timestamp: ts,
    },
    {
      role: 'toolResult',
      toolCallId: 'tc_build',
      toolName: 'run_build',
      content: [{ type: 'text', text: 'build ok' }],
      isError: false,
      timestamp: ts,
    },
  ];
}

function createMockDbModel(rows: Array<Record<string, unknown>>, keyField: string, expiryField: string) {
  return {
    select: () => {
      const result = Promise.resolve(rows.map((row) => ({ ...row })));
      return Object.assign(result, {
        where: async (cond: Record<string, unknown>) =>
          rows.filter((row) => {
            if (typeof cond[keyField] === 'string') return row[keyField] === cond[keyField];
            return true;
          }),
      });
    },
    create: async (row: Record<string, unknown>) => {
      rows.push({ ...row });
    },
    delete: () => ({
      where: async (cond: Record<string, unknown>) => {
        if (typeof cond[keyField] === 'string') {
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (rows[i]?.[keyField] === cond[keyField]) rows.splice(i, 1);
          }
          return;
        }
        const range = cond[expiryField] as { $lte?: number; $lt?: number } | undefined;
        if (range && typeof range.$lte === 'number') {
          const cutoff = range.$lte;
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (Number(rows[i]?.[expiryField] ?? 0) <= cutoff) rows.splice(i, 1);
          }
        } else if (range && typeof range.$lt === 'number') {
          const cutoff = range.$lt;
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (Number(rows[i]?.[expiryField] ?? 0) < cutoff) rows.splice(i, 1);
          }
        }
      },
    }),
  };
}

describe('TurnContinuationStore & TurnSuspension (Phase 4B)', () => {
  it('suspends with stable promptId/payloadHash and enforces single-winner idempotent resolution', async () => {
    const clock = createClock(10_000);
    const store = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 60_000 });

    const created = await store.suspend({
      sessionKey: 'sess-approval-1',
      taskId: 'tsk_child_1',
      parentTaskId: 'tsk_root_1',
      kind: 'approval',
      humanOnly: true,
      requesterSubjectId: 'alice',
      summary: 'Confirm running database migration?',
      payload: { tool: 'exec', command: 'pnpm db:migrate' },
      options: [
        { value: 'approve-once', label: '允许一次', aliases: ['确认', 'yes'], role: 'approve' },
        { value: 'reject', label: '拒绝', aliases: ['否', 'no'], role: 'reject' },
      ],
    });

    expect(created.promptId).toMatch(/^prm_[0-9a-f]+$/u);
    expect(created.payloadHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(created.status).toBe('pending');
    expect(created.taskId).toBe('tsk_child_1');
    expect(created.parentTaskId).toBe('tsk_root_1');
    expect(created.createdAt).toBe(10_000);
    expect(created.expiresAt).toBe(70_000);

    // Payload hash is deterministic and binds payload + session/summary metadata.
    const recomputedHash = computeSuspensionPayloadHash({
      sessionKey: 'sess-approval-1',
      taskId: 'tsk_child_1',
      parentTaskId: 'tsk_root_1',
      kind: 'approval',
      humanOnly: true,
      requesterSubjectId: 'alice',
      summary: 'Confirm running database migration?',
      payload: { command: 'pnpm db:migrate', tool: 'exec' },
      options: created.options,
    });
    expect(created.payloadHash).toBe(recomputedHash);

    // Concurrent resolve race: only one winner succeeds; the loser gets already_resolved.
    const [winner, loser] = await Promise.all([
      store.resolve(created.promptId, {
        decision: 'approve-once',
        resolvedBy: 'alice',
        actorKind: 'human',
        source: 'button',
        expectedPayloadHash: created.payloadHash,
      }),
      store.resolve(created.promptId, {
        decision: 'reject',
        resolvedBy: 'alice',
        actorKind: 'human',
        source: 'text',
      }),
    ]);

    expect(winner.ok).toBe(true);
    if (winner.ok) {
      expect(winner.continuation.status).toBe('resolved');
      expect(winner.continuation.resolution?.decision).toBe('approve-once');
      expect(winner.continuation.resolution?.resolvedBy).toBe('alice');
      expect(winner.continuation.resolvedAt).toBe(10_000);
    }

    expect(loser).toMatchObject({ ok: false, reason: 'already_resolved' });
    expect(await store.listPending('sess-approval-1')).toEqual([]);

    // Non-existent promptId returns not_found.
    expect(await store.resolve('prm_missing', { decision: 'approve' })).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('rejects unauthorized principals, agent-resolved humanOnly prompts, and tampered payloadHash without consuming pending state', async () => {
    const clock = createClock(20_000);
    const store = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 60_000 });

    const humanPrompt = await store.suspend({
      sessionKey: 'sess-auth',
      kind: 'approval',
      humanOnly: true,
      requesterSubjectId: 'owner-1',
      summary: 'Approve config edit',
      payload: { path: 'zhin.config.yml' },
    });

    // Agent cannot resolve a humanOnly suspension.
    const agentAttempt = await store.resolve(humanPrompt.promptId, {
      decision: 'approve',
      resolvedBy: 'owner-1',
      actorKind: 'agent',
    });
    expect(agentAttempt).toMatchObject({ ok: false, reason: 'unauthorized' });

    // Wrong subject cannot resolve.
    const wrongUserAttempt = await store.resolve(humanPrompt.promptId, {
      decision: 'approve',
      resolvedBy: 'intruder-2',
      actorKind: 'human',
    });
    expect(wrongUserAttempt).toMatchObject({ ok: false, reason: 'unauthorized' });

    // Tampered payloadHash cannot resolve.
    const tamperedHashAttempt = await store.resolve(humanPrompt.promptId, {
      decision: 'approve',
      resolvedBy: 'owner-1',
      actorKind: 'human',
      expectedPayloadHash: '0'.repeat(64),
    });
    expect(tamperedHashAttempt).toMatchObject({ ok: false, reason: 'unauthorized' });

    // Original prompt is still pending and resolvable by the authorized human.
    expect(await store.listPending('sess-auth')).toHaveLength(1);
    const valid = await store.resolve(humanPrompt.promptId, {
      decision: 'approve',
      resolvedBy: 'owner-1',
      actorKind: 'human',
      expectedPayloadHash: humanPrompt.payloadHash,
    });
    expect(valid.ok).toBe(true);

    // Delegation prompt with humanOnly=false CAN be resolved by parent/system agent.
    const delegated = await store.suspend({
      sessionKey: 'sess-auth',
      kind: 'delegation',
      humanOnly: false,
      taskId: 'tsk_research_1',
      summary: 'Wait for research subagent',
    });
    const delegatedResolve = await store.resolve(delegated.promptId, {
      decision: 'completed',
      actorKind: 'agent',
      resolvedBy: 'research-agent',
      source: 'task',
      payload: { report: 'done' },
    });
    expect(delegatedResolve.ok).toBe(true);
  });

  it('supports cancel, cancelBySession, and terminal state transitions', async () => {
    const clock = createClock(30_000);
    const store = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 60_000 });

    const p1 = await store.suspend({
      sessionKey: 'sess-cancel',
      kind: 'clarification',
      summary: 'Question 1',
    });
    const p2 = await store.suspend({
      sessionKey: 'sess-cancel',
      kind: 'clarification',
      summary: 'Question 2',
      ttlMs: 1_000,
    });
    const otherSession = await store.suspend({
      sessionKey: 'sess-keep',
      kind: 'clarification',
      summary: 'Other session prompt',
    });

    clock.advance(2_000); // p2 is now expired; p1 is still pending.
    const canceled = await store.cancelBySession('sess-cancel', 'user cleared session');
    expect(canceled.map((item) => item.promptId)).toEqual([p1.promptId]);
    expect(canceled[0]?.status).toBe('canceled');
    expect(canceled[0]?.cancelReason).toBe('user cleared session');

    // Resolving a canceled continuation yields canceled.
    expect(await store.resolve(p1.promptId, { decision: 'anything' })).toMatchObject({
      ok: false,
      reason: 'canceled',
    });
    // Re-canceling returns canceled.
    expect(await store.cancel(p1.promptId)).toMatchObject({
      ok: false,
      reason: 'canceled',
    });
    // p2 expired rather than canceled.
    expect(await store.resolve(p2.promptId, { decision: 'anything' })).toMatchObject({
      ok: false,
      reason: 'expired',
    });
    // Other session was untouched.
    expect(await store.listPending('sess-keep')).toHaveLength(1);
    expect((await store.get(otherSession.promptId))?.status).toBe('pending');
  });

  it('hydrates persisted pending continuations across restart/HMR and auto-expires stale ones', async () => {
    const clock = createClock(100_000);
    const adapter = new InMemoryContinuationPersistenceAdapter();
    const store1 = new TurnContinuationStore({ adapter, now: clock.now });

    const shortLived = await store1.suspend({
      sessionKey: 'sess-hmr',
      kind: 'approval',
      summary: 'Short lived prompt',
      ttlMs: 5_000,
    });
    const longLived = await store1.suspend({
      sessionKey: 'sess-hmr',
      kind: 'clarification',
      requesterSubjectId: 'u1',
      summary: 'Long lived prompt',
      ttlMs: 60_000,
    });
    const alreadyDone = await store1.suspend({
      sessionKey: 'sess-hmr',
      kind: 'approval',
      requesterSubjectId: 'u1',
      summary: 'Already resolved before HMR',
      ttlMs: 60_000,
    });
    await store1.resolve(alreadyDone.promptId, { decision: 'approve', resolvedBy: 'u1', actorKind: 'human' });

    // Simulate HMR / process restart 10s later: shortLived has expired, longLived is still valid.
    clock.advance(10_000);
    const store2 = new TurnContinuationStore({ adapter, now: clock.now });
    const hydration = await store2.hydrate();

    expect(hydration).toEqual({
      loaded: 3,
      pending: 1,
      expired: 1,
    });

    const active = await store2.listPending('sess-hmr');
    expect(active).toHaveLength(1);
    expect(active[0]?.promptId).toBe(longLived.promptId);

    // Persistence adapter had stale shortLived pruned automatically during hydrate().
    const persisted = await adapter.loadAll();
    expect(persisted.some((entry) => entry.promptId === shortLived.promptId)).toBe(false);
    expect(persisted.some((entry) => entry.promptId === longLived.promptId)).toBe(true);

    // Late resolve on auto-expired prompt still reports expired; longLived resolves cleanly.
    expect(await store2.resolve(shortLived.promptId, { decision: 'approve' })).toMatchObject({
      ok: false,
      reason: 'expired',
    });
    expect(await store2.resolve(alreadyDone.promptId, { decision: 'approve', resolvedBy: 'u1', actorKind: 'human' })).toMatchObject({
      ok: false,
      reason: 'already_resolved',
    });
    const okLong = await store2.resolve(longLived.promptId, { decision: 'option-a', resolvedBy: 'u1', actorKind: 'human' });
    expect(okLong.ok).toBe(true);
  });

  it('persists, hydrates, and prunes via DatabaseContinuationPersistenceAdapter', async () => {
    const clock = createClock(500_000);
    const rows: Array<Record<string, unknown>> = [];
    const mockModel = createMockDbModel(rows, 'prompt_id', 'expires_at');
    const dbHost = { models: new Map([[AGENT_TURN_CONTINUATION_TABLE, mockModel]]) };

    const store1 = new TurnContinuationStore({
      adapter: new DatabaseContinuationPersistenceAdapter(dbHost as never),
      now: clock.now,
    });

    const p1 = await store1.suspend({
      sessionKey: 'sess-db',
      kind: 'delegation',
      humanOnly: false,
      taskId: 'tsk_db_1',
      summary: 'Wait for background job',
      ttlMs: 30_000,
    });
    expect(rows).toHaveLength(1);

    const store2 = new TurnContinuationStore({
      adapter: new DatabaseContinuationPersistenceAdapter(dbHost as never),
      now: clock.now,
    });
    const hydrated = await store2.hydrate();
    expect(hydrated).toEqual({ loaded: 1, pending: 1, expired: 0 });
    expect((await store2.get(p1.promptId))?.taskId).toBe('tsk_db_1');

    clock.advance(40_000);
    const pruned = await store2.pruneExpired();
    expect(pruned).toBe(1);
    expect(rows).toHaveLength(0);
    expect(await store2.get(p1.promptId)).toBeUndefined();
  });

  describe('matchInboundContinuation', () => {
    it('matches explicit promptId callbacks (value, index, label, cancel) and enforces principal/hash checks', async () => {
      const clock = createClock(1_000);
      const store = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 60_000 });

      const cont = await store.suspend({
        sessionKey: 'group:100',
        kind: 'approval',
        humanOnly: true,
        requesterSubjectId: 'alice',
        summary: 'Allow file write?',
        options: [
          { value: 'approve-once', label: '允许一次', aliases: ['确认', 'yes'] },
          { value: 'reject', label: '拒绝', aliases: ['no'] },
        ],
      });

      // Explicit promptId + option value callback
      const byValue = await matchInboundContinuation(store, {
        sessionKey: 'group:100',
        promptId: cont.promptId,
        text: 'approve-once',
        subjectId: 'alice',
        actorKind: 'human',
        payloadHash: cont.payloadHash,
      });
      expect(byValue.matched).toBe(true);
      if (byValue.matched) {
        expect(byValue.decision).toMatchObject({
          kind: 'option',
          value: 'approve-once',
          label: '允许一次',
          optionIndex: 1,
        });
        expect(byValue.resume).toMatchObject({
          kind: 'resume',
          sessionKey: 'group:100',
          promptId: cont.promptId,
          payloadHash: cont.payloadHash,
          suspensionKind: 'approval',
        });
      }

      // Unauthorized principal rejected without resolving prompt
      const badUser = await matchInboundContinuation(store, {
        sessionKey: 'group:100',
        promptId: cont.promptId,
        text: '1',
        subjectId: 'bob',
      });
      expect(badUser).toEqual({
        matched: false,
        reason: 'unauthorized',
        promptId: cont.promptId,
      });
      expect(await store.listPending('group:100')).toHaveLength(1);

      // Cross-session promptId replay rejected
      const crossSession = await matchInboundContinuation(store, {
        sessionKey: 'group:999',
        promptId: cont.promptId,
        text: '1',
        subjectId: 'alice',
      });
      expect(crossSession).toEqual({
        matched: false,
        reason: 'unauthorized',
        promptId: cont.promptId,
      });

      // Tampered payloadHash rejected
      const badHash = await matchInboundContinuation(store, {
        sessionKey: 'group:100',
        promptId: cont.promptId,
        text: '1',
        subjectId: 'alice',
        payloadHash: 'f'.repeat(64),
      });
      expect(badHash).toEqual({
        matched: false,
        reason: 'unauthorized',
        promptId: cont.promptId,
      });
    });

    it('matches single active prompt by option number, label/alias, or cancel keyword, and rejects unauthorized responders', async () => {
      const clock = createClock(5_000);
      const store = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 60_000 });

      const cont = await store.suspend({
        sessionKey: 'group:200',
        kind: 'approval',
        humanOnly: true,
        requesterSubjectId: 'alice',
        summary: 'Choose deploy target',
        options: [
          { value: 'staging', label: '预发环境', aliases: ['staging'] },
          { value: 'prod', label: '生产环境', aliases: ['production'] },
        ],
      });

      // Unrelated chat from another member is simply no_match (not unauthorized).
      const chatFromBob = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: '今天中午吃什么？',
        subjectId: 'bob',
      });
      expect(chatFromBob).toEqual({
        matched: false,
        reason: 'no_match',
        promptId: cont.promptId,
      });

      // Bob explicitly trying to answer Alice's restricted prompt is unauthorized.
      const hijackedByBob = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: '1',
        subjectId: 'bob',
      });
      expect(hijackedByBob).toEqual({
        matched: false,
        reason: 'unauthorized',
        promptId: cont.promptId,
      });
      expect(await store.listPending('group:200')).toHaveLength(1);

      // Option number (including fullwidth digit)
      const byNumber = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: '２',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(byNumber.matched).toBe(true);
      if (byNumber.matched) {
        expect(byNumber.decision).toMatchObject({
          kind: 'option',
          value: 'prod',
          label: '生产环境',
          optionIndex: 2,
        });
      }

      // Option label / alias (case & trailing punctuation insensitive)
      const byLabel = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: '预发环境！',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(byLabel.matched).toBe(true);
      if (byLabel.matched) {
        expect(byLabel.decision).toMatchObject({
          kind: 'option',
          value: 'staging',
          optionIndex: 1,
        });
      }

      const byAlias = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: 'Staging',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(byAlias.matched).toBe(true);
      if (byAlias.matched) {
        expect(byAlias.decision.value).toBe('staging');
      }

      // Cancel keywords (Chinese & English)
      const cancelZh = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: '取消',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(cancelZh.matched).toBe(true);
      if (cancelZh.matched) {
        expect(cancelZh.decision).toMatchObject({ kind: 'cancel', value: 'cancel' });
        expect(cancelZh.resume.kind).toBe('resume');
      }

      const cancelEn = await matchInboundContinuation(store, {
        sessionKey: 'group:200',
        text: 'Cancel!',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(cancelEn.matched).toBe(true);
      if (cancelEn.matched) {
        expect(cancelEn.decision).toMatchObject({ kind: 'cancel', value: 'cancel' });
      }
    });

    it('silently expires and cleans up stale prompts with zero spam to unrelated group messages', async () => {
      const clock = createClock(10_000);
      const adapter = new InMemoryContinuationPersistenceAdapter();
      const store = new TurnContinuationStore({ adapter, now: clock.now });

      const stale = await store.suspend({
        sessionKey: 'group:quiet',
        kind: 'approval',
        humanOnly: true,
        summary: 'Confirm cleanup?',
        ttlMs: 5_000,
        options: [
          { value: 'yes', label: '确认' },
          { value: 'no', label: '取消' },
        ],
      });

      // Advance past expiry.
      clock.advance(6_000);

      // Unrelated group chat arrives after expiry -> silent { matched: false }, zero error/spam!
      const unrelatedChat = await matchInboundContinuation(store, {
        sessionKey: 'group:quiet',
        text: '下班去吃火锅吗',
        subjectId: 'member-2',
      });
      expect(unrelatedChat.matched).toBe(false);
      expect(unrelatedChat).not.toHaveProperty('message');

      // Even typing "1" or clicking stale button after expiry returns matched: false silently.
      const staleNumber = await matchInboundContinuation(store, {
        sessionKey: 'group:quiet',
        text: '1',
        subjectId: 'member-1',
      });
      expect(staleNumber.matched).toBe(false);

      const staleButton = await matchInboundContinuation(store, {
        sessionKey: 'group:quiet',
        promptId: stale.promptId,
        text: '1',
        subjectId: 'member-1',
      });
      expect(staleButton).toEqual({
        matched: false,
        reason: 'expired',
        promptId: stale.promptId,
      });

      // Stale prompt is completely evicted from pending & persistence adapter.
      expect(await store.listPending('group:quiet')).toEqual([]);
      expect(await adapter.loadAll()).toEqual([]);
    });

    it('returns ambiguous when multiple pending prompts exist without explicit promptId', async () => {
      const clock = createClock(1_000);
      const store = new TurnContinuationStore({ now: clock.now });

      const p1 = await store.suspend({
        sessionKey: 'sess-multi',
        kind: 'approval',
        requesterSubjectId: 'alice',
        summary: 'First',
        options: [{ value: 'a', label: 'A' }],
      });
      await store.suspend({
        sessionKey: 'sess-multi',
        kind: 'approval',
        requesterSubjectId: 'alice',
        summary: 'Second',
        options: [{ value: 'b', label: 'B' }],
      });

      const ambiguous = await matchInboundContinuation(store, {
        sessionKey: 'sess-multi',
        text: '1',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(ambiguous).toEqual({ matched: false, reason: 'ambiguous' });

      const explicit = await matchInboundContinuation(store, {
        sessionKey: 'sess-multi',
        promptId: p1.promptId,
        text: '1',
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(explicit.matched).toBe(true);
    });
  });

  describe('TurnCheckpointStore bridge', () => {
    it('suspends with checkpoint, persists checkpointId, consumes on winning resolve, and clears on cancel', async () => {
      const clock = createClock(50_000);
      const cpRows: Array<Record<string, unknown>> = [];
      const cpModel = createMockDbModel(cpRows, 'session_id', 'updated_at');
      const cpDbHost = { models: new Map([['agent_turn_checkpoints', cpModel]]) };

      const checkpointStore = new TurnCheckpointStore({ ttlMs: 120_000, now: clock.now });
      checkpointStore.activateDatabase(new DatabaseTurnCheckpointStorage(cpDbHost as never));

      const continuationStore = new TurnContinuationStore({ now: clock.now, defaultTtlMs: 120_000 });
      const bridge = checkpointStore.attachContinuationStore(continuationStore);
      expect(checkpointStore.attachedContinuationBridge).toBe(bridge);

      const messages = createSampleCheckpointMessages(clock.now());
      const { continuation, checkpoint } = await bridge.suspendWithCheckpoint(
        {
          sessionKey: 'sess-bridge-1',
          kind: 'approval',
          humanOnly: true,
          requesterSubjectId: 'alice',
          summary: 'Deploy built artifact to production?',
          options: [
            { value: 'deploy', label: '确认部署' },
            { value: 'abort', label: '放弃' },
          ],
        },
        {
          promptText: '构建并部署生产环境',
          messages,
          iterations: 1,
          updatedAt: clock.now(),
        },
      );

      expect(checkpoint?.checkpointId).toMatch(/^chk_/u);
      expect(continuation.checkpointId).toBe(checkpoint?.checkpointId);

      // Fresh checkpoint store restores checkpointId from DatabaseTurnCheckpointStorage.
      const reloadedCpStore = new TurnCheckpointStore({ ttlMs: 120_000, now: clock.now });
      reloadedCpStore.activateDatabase(new DatabaseTurnCheckpointStorage(cpDbHost as never));
      const reloadedBridge = createCheckpointContinuationBridge(reloadedCpStore, continuationStore);

      const peeked = await reloadedBridge.peekCheckpointForContinuation(continuation);
      expect(peeked?.checkpointId).toBe(continuation.checkpointId);
      expect(peeked?.messages).toHaveLength(3);

      // Unauthorized resolve MUST NOT consume the checkpoint.
      const unauthorized = await reloadedBridge.resolveAndConsumeCheckpoint(continuation.promptId, {
        decision: 'deploy',
        resolvedBy: 'bob',
      });
      expect(unauthorized).toMatchObject({ ok: false, reason: 'unauthorized' });
      expect(await reloadedCpStore.peek('sess-bridge-1')).toBeDefined();

      // Winning resolve consumes the checkpoint once.
      const resolved = await reloadedBridge.resolveAndConsumeCheckpoint(continuation.promptId, {
        decision: 'deploy',
        resolvedBy: 'alice',
        actorKind: 'human',
      });
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.checkpoint?.checkpointId).toBe(continuation.checkpointId);
        expect(resolved.checkpoint?.messages).toHaveLength(3);
      }
      expect(await reloadedCpStore.peek('sess-bridge-1')).toBeUndefined();

      // Duplicate resolve fails idempotently without errors.
      const duplicate = await reloadedBridge.resolveAndConsumeCheckpoint(continuation.promptId, {
        decision: 'deploy',
        resolvedBy: 'alice',
        actorKind: 'human',
      });
      expect(duplicate).toMatchObject({ ok: false, reason: 'already_resolved' });

      // Second suspension + cancel clears linked checkpoint cleanly.
      const { continuation: cont2 } = await bridge.suspendWithCheckpoint(
        {
          sessionKey: 'sess-bridge-2',
          kind: 'clarification',
          requesterSubjectId: 'alice',
          summary: 'Pick environment',
        },
        {
          promptText: '选择环境',
          messages,
          iterations: 1,
          updatedAt: clock.now(),
        },
      );
      expect(await checkpointStore.peek('sess-bridge-2')).toBeDefined();

      const canceled = await bridge.cancelAndClearCheckpoint(cont2.promptId, 'user canceled', undefined, {
        subjectId: 'alice',
        actorKind: 'human',
      });
      expect(canceled.ok).toBe(true);
      expect(await checkpointStore.peek('sess-bridge-2')).toBeUndefined();
    });

    it('links an already-saved TurnCheckpointStore checkpoint when suspendWithCheckpoint omits checkpoint payload', async () => {
      const clock = createClock(80_000);
      const checkpointStore = new TurnCheckpointStore({ now: clock.now });
      const continuationStore = new TurnContinuationStore({ now: clock.now });
      const bridge = checkpointStore.attachContinuationStore(continuationStore);

      await checkpointStore.save({
        sessionId: 'sess-existing-cp',
        promptText: '跑两步工具',
        messages: createSampleCheckpointMessages(clock.now()),
        iterations: 1,
        updatedAt: clock.now(),
      });

      const { continuation, checkpoint } = await bridge.suspendWithCheckpoint({
        sessionKey: 'sess-existing-cp',
        kind: 'approval',
        requesterSubjectId: 'alice',
        summary: 'Continue step 2?',
      });

      expect(checkpoint).toBeDefined();
      expect(continuation.checkpointId).toBe('sess-existing-cp');

      const resolved = await bridge.resolveAndConsumeCheckpoint(continuation.promptId, {
        decision: 'yes',
        resolvedBy: 'alice',
        actorKind: 'human',
      });
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.checkpoint?.promptText).toBe('跑两步工具');
      }
      expect(await checkpointStore.peek('sess-existing-cp')).toBeUndefined();
    });

    it('fails closed on missing actorKind, missing requesterSubjectId for approval/humanOnly, and unauthorized cancel', async () => {
      const clock = createClock(90_000);
      const store = new TurnContinuationStore({ now: clock.now });

      const unownedApproval = await store.suspend({
        sessionKey: 'sess-sec',
        kind: 'approval',
        humanOnly: false, // approval always forces humanOnly=true
        summary: 'Approve without owner?',
        options: [{ value: 'yes', label: 'Yes' }],
      });
      expect(unownedApproval.humanOnly).toBe(true);

      // Missing requesterSubjectId on approval fails closed on both resolve and inbound routing
      expect(await store.resolve(unownedApproval.promptId, {
        decision: 'yes',
        resolvedBy: 'alice',
        actorKind: 'human',
      })).toMatchObject({ ok: false, reason: 'unauthorized' });
      expect(await matchInboundContinuation(store, {
        sessionKey: 'sess-sec',
        promptId: unownedApproval.promptId,
        text: '1',
        subjectId: 'alice',
        actorKind: 'human',
      })).toMatchObject({ matched: false, reason: 'unauthorized' });

      const ownedApproval = await store.suspend({
        sessionKey: 'sess-sec',
        kind: 'approval',
        requesterSubjectId: 'alice',
        summary: 'Owned approval',
        options: [{ value: 'yes', label: 'Yes' }],
      });

      // Missing actorKind is never assumed to be human
      expect(await store.resolve(ownedApproval.promptId, {
        decision: 'yes',
        resolvedBy: 'alice',
      })).toMatchObject({ ok: false, reason: 'unauthorized' });
      expect(await matchInboundContinuation(store, {
        sessionKey: 'sess-sec',
        promptId: ownedApproval.promptId,
        text: '1',
        subjectId: 'alice',
      })).toMatchObject({ matched: false, reason: 'unauthorized' });

      // Unauthorized cancel rejected (missing auth, agent, or wrong user)
      expect(await store.cancel(ownedApproval.promptId, 'sneaky')).toMatchObject({
        ok: false,
        reason: 'unauthorized',
      });
      expect(await store.cancel(ownedApproval.promptId, 'agent cancel', undefined, {
        actorKind: 'agent',
        subjectId: 'alice',
      })).toMatchObject({ ok: false, reason: 'unauthorized' });
      expect(await store.cancel(ownedApproval.promptId, 'wrong user', undefined, {
        actorKind: 'human',
        subjectId: 'bob',
      })).toMatchObject({ ok: false, reason: 'unauthorized' });

      // Owner human cancel succeeds
      expect(await store.cancel(ownedApproval.promptId, 'owner cancel', undefined, {
        actorKind: 'human',
        subjectId: 'alice',
      })).toMatchObject({ ok: true });
    });
  });
});
