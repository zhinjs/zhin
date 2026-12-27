import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChatOwnerClaimCode } from '@zhin.js/kernel';
import {
  TurnTraceCollector,
  createFileTurnTraceStore,
  createScopedTraceJournal,
  createTracingJournal,
  formatTurnTrace,
  noteTurnTrace,
  registerTurnTrace,
  scrubSecrets,
} from '../../src/trace/index.js';
import type { TurnEvent } from '../../src/event/turn-event.js';

function clock(start = 1_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

function collector(time = clock()) {
  return new TurnTraceCollector({
    turnId: 'turn-1',
    sessionKey: 'im:qq:bot:group:42',
    principal: { subjectId: 'u-7', displayName: 'Alice', roles: ['user'] },
  }, time.now);
}

describe('TurnTraceCollector', () => {
  it('captures every trace field of a turn', () => {
    const time = clock();
    const trace = collector(time);
    const events: TurnEvent[] = [
      { type: 'turn_start', sessionId: 'im:qq:bot:group:42', turnId: 'turn-1' },
      { type: 'iteration_start', iteration: 1, maxIterations: 6 },
      { type: 'usage', usage: { promptTokens: 120, completionTokens: 30, totalTokens: 150 } },
      { type: 'tool_call', toolName: 'web_search', args: { query: 'zhin' }, toolUseId: 't1' },
    ];
    for (const event of events) trace.record(event);
    time.advance(40);
    trace.record({ type: 'tool_result', toolName: 'web_search', output: 'x'.repeat(512), durationMs: 40, toolUseId: 't1' });
    trace.record({ type: 'tool_call', toolName: 'read_file', args: { path: 'a.txt' }, toolUseId: 't2' });
    trace.record({ type: 'tool_failed', toolName: 'read_file', toolUseId: 't2', error: 'ENOENT', durationMs: 3 });
    trace.record({ type: 'tool_denied', toolName: 'bash', toolUseId: 't3', policy: 'group_member', reason: '群成员不能执行命令' });
    trace.note({ kind: 'budget_extended', from: 6, to: 16 });
    trace.note({ kind: 'continuation', index: 1 });
    trace.record({ type: 'usage', usage: { promptTokens: 200, completionTokens: 20, totalTokens: 220 } });
    time.advance(10);
    trace.record({ type: 'error', error: new Error('provider down'), recoverable: false, code: 'provider_unavailable' });

    const snapshot = trace.snapshot();
    expect(snapshot).toMatchObject({
      turn_id: 'turn-1',
      session_key: 'im:qq:bot:group:42',
      principal: { subject_id: 'u-7', display_name: 'Alice', roles: ['user'] },
      started_at: 1_000,
      ended_at: 1_050,
      duration_ms: 50,
      usage: { prompt_tokens: 320, completion_tokens: 50, total_tokens: 370 },
      budget: { extensions: [{ from: 6, to: 16 }], continuations: 1 },
      termination: { status: 'failed', code: 'provider_unavailable', reason: 'provider down' },
    });
    expect(snapshot.model_calls).toHaveLength(2);
    expect(snapshot.tool_calls).toEqual([
      expect.objectContaining({ tool_name: 'web_search', status: 'ok', duration_ms: 40, result_size: 512, args_summary: '{"query":"zhin"}' }),
      expect.objectContaining({ tool_name: 'read_file', status: 'failed', error: 'ENOENT' }),
      expect.objectContaining({ tool_name: 'bash', status: 'denied', policy: 'group_member' }),
    ]);
    expect(snapshot.timeline.at(-1)).toMatchObject({ kind: 'end' });
    // Raw tool output is never stored, only its size.
    expect(JSON.stringify(snapshot)).not.toContain('x'.repeat(100));
  });

  it('#1250 batch 39: the model-visible tool result size replaces the raw size, which is kept apart', () => {
    const trace = collector();
    trace.record({ type: 'tool_call', toolName: 'voice_tts', args: { text: 'hi' }, toolUseId: 'v1' });
    trace.record({ type: 'tool_result', toolName: 'voice_tts', output: 'a'.repeat(11_559), durationMs: 7, toolUseId: 'v1' });
    trace.note({ kind: 'tool_model_result', tool_use_id: 'v1', size: 240 });
    trace.record({ type: 'tool_call', toolName: 'grep', args: {}, toolUseId: 'g1' });
    trace.record({ type: 'tool_result', toolName: 'grep', output: 'hit', durationMs: 1, toolUseId: 'g1' });
    trace.note({ kind: 'tool_model_result', tool_use_id: 'g1', size: 3 });
    // A failed call keeps no size; an unknown id changes nothing.
    trace.record({ type: 'tool_failed', toolName: 'bash', toolUseId: 'b1', error: 'no', durationMs: 1 });
    trace.note({ kind: 'tool_model_result', tool_use_id: 'b1', size: 9 });
    trace.note({ kind: 'tool_model_result', tool_use_id: 'missing', size: 9 });
    const snapshot = trace.snapshot();
    expect(snapshot.tool_calls[0]).toMatchObject({ tool_name: 'voice_tts', result_size: 240, raw_result_size: 11_559 });
    expect(snapshot.tool_calls[1]).toMatchObject({ tool_name: 'grep', result_size: 3 });
    expect(snapshot.tool_calls[1]).not.toHaveProperty('raw_result_size');
    expect(snapshot.tool_calls[2]).not.toHaveProperty('result_size');
    expect(snapshot.timeline.filter(entry => entry.kind === 'tool_result').map(entry => entry.detail))
      .toEqual(['voice_tts ok 7ms 240 chars (raw 11559 chars)', 'grep ok 1ms 3 chars']);
    expect(formatTurnTrace(snapshot)).toContain('240 字符（工具原始输出 11559 字符）');
  });

  it('records how a turn was admitted behind other turns (#725)', () => {
    const trace = collector();
    trace.note({ kind: 'admission', queued_ms: 1_200, merged_messages: 3, superseded_previous: true });
    expect(trace.snapshot().timeline.at(-1)).toMatchObject({
      kind: 'admission',
      detail: "queued 1200ms, merged 3 messages, replaced the sender's unanswered turn",
    });
  });

  it('records the trigger message and the wait before the turn started (#1250)', () => {
    const time = clock(30_000);
    const trace = collector(time);
    trace.note({ kind: 'trigger', text: '天气   北京 sk-abcdefghijklmnopqrstuvwxyz0123456789' + 'x'.repeat(300), sender_id: 'u-7',
      sender_name: 'Alice', conversation: 'private:u-7', message_id: 'm-1', received_at: 5_000, merged_messages: 2, queued_ms: 3_000 });
    trace.note({ kind: 'trigger', text: 'second trigger is ignored' });
    const snapshot = trace.snapshot();
    expect(snapshot.trigger).toMatchObject({ sender_id: 'u-7', sender_name: 'Alice', conversation: 'private:u-7', message_id: 'm-1',
      received_at: 5_000, wait_before_start_ms: 25_000, merged_messages: 2, queued_ms: 3_000 });
    expect(snapshot.trigger!.text.startsWith('天气 北京 ')).toBe(true);
    expect(snapshot.trigger!.text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(snapshot.trigger!.text.length).toBeLessThanOrEqual(121);
    const text = formatTurnTrace(snapshot);
    expect(text).toContain('触发消息: "天气 北京');
    expect(text).toContain('发送者: u-7 (Alice)  会话: private:u-7');
    expect(text).toContain('收到 → 回合开始: 25.0s（合流 2 条消息，排队等待前一回合 3.0s）');
  });

  it('shows the pre-start wait as the first timeline line', () => {
    const time = clock(10_000);
    const trace = collector(time);
    trace.note({ kind: 'trigger', text: 'hi', received_at: 7_500 });
    trace.record({ type: 'iteration_start', iteration: 1 } as TurnEvent);
    const text = formatTurnTrace(trace.snapshot());
    const timeline = text.slice(text.indexOf('时间线:'));
    expect(timeline.split('\n')[1]).toMatch(/^\s+-\s*2\.5s\s+received\s+收到触发消息$/u);
  });

  it('ignores events after the terminal and closes running tools', () => {
    const trace = collector();
    trace.record({ type: 'tool_call', toolName: 'slow', args: {}, toolUseId: 't1' });
    trace.record({ type: 'turn_cancelled', reason: 'superseded by new message', code: 'superseded' });
    trace.record({ type: 'turn_end', output: [], usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } });
    const snapshot = trace.snapshot();
    expect(snapshot.termination).toMatchObject({ status: 'cancelled', code: 'superseded' });
    expect(snapshot.tool_calls[0]?.status).toBe('cancelled');
  });

  it('records a turn that ended on a failed model request as failed, with the failure kind (#1250 b40)', () => {
    const trace = collector();
    trace.record({ type: 'turn_end', output: [{ type: 'text', content: '连接模型服务失败，请检查网络后再试。' }],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      modelFailure: { kind: 'network', message: '连接模型服务失败，请检查网络后再试', service: 'relay' } });
    expect(trace.snapshot().termination).toEqual({ status: 'failed', code: 'model_error:network', reason: '连接模型服务失败，请检查网络后再试' });
  });

  it('finalizes a turn that never emitted a terminal event', () => {
    const trace = collector();
    trace.finalize();
    expect(trace.snapshot().termination.status).toBe('unknown');
  });
});

describe('sub-agent nesting', () => {
  it('nests child turn events routed through a scoped journal', async () => {
    const parent = collector();
    const committed: TurnEvent[] = [];
    const journal = createTracingJournal({ append: (event) => { committed.push(event); } }, parent);
    const childJournal = createScopedTraceJournal(journal, { turnId: 'turn-1:actor:researcher:m1', sessionKey: 's#subagent:1' });

    await journal.append({ type: 'tool_call', toolName: 'run_subagent', args: { task: 'scan' }, toolUseId: 'p1' });
    await childJournal.append({ type: 'tool_call', toolName: 'grep', args: { pattern: 'TODO' }, toolUseId: 'c1' });
    await childJournal.append({ type: 'tool_result', toolName: 'grep', output: 'hit', durationMs: 5, toolUseId: 'c1' });
    noteTurnTrace('turn-1:actor:researcher:m1', { kind: 'budget_extended', from: 4, to: 8 }); // not registered: no-op
    const release = registerTurnTrace(parent);
    noteTurnTrace('turn-1:actor:researcher:m1', { kind: 'budget_extended', from: 4, to: 8 });
    release();
    await journal.append({ type: 'tool_result', toolName: 'run_subagent', output: 'done', durationMs: 50, toolUseId: 'p1' });
    parent.record({ type: 'turn_end', output: [], usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } });
    parent.finalize();

    // The real journal still receives every event, child ones included.
    expect(committed).toHaveLength(4);
    const snapshot = parent.snapshot();
    expect(snapshot.tool_calls.map(tool => tool.tool_name)).toEqual(['run_subagent']);
    expect(snapshot.subagents).toHaveLength(1);
    const child = snapshot.subagents[0]!;
    expect(child).toMatchObject({
      turn_id: 'turn-1:actor:researcher:m1',
      session_key: 's#subagent:1',
      principal: { subject_id: 'u-7' },
      budget: { extensions: [{ from: 4, to: 8 }] },
      termination: { status: 'unknown' },
    });
    expect(child.tool_calls).toEqual([expect.objectContaining({ tool_name: 'grep', status: 'ok', result_size: 3 })]);
    expect(formatTurnTrace(snapshot)).toContain('子 agent:');
  });

  it('records the initiator trust level so every high-risk call is traceable to who started it (#726)', () => {
    const trace = new TurnTraceCollector({
      turnId: 'turn-9',
      sessionKey: 'im:qq:bot:group:42',
      principal: { subjectId: 'u-7', roles: ['user'], trustLevel: 'group_member' },
    });
    trace.record({ type: 'tool_denied', toolName: 'bash', policy: 'trust-level', reason: 'no shell', toolUseId: 'b1' } as TurnEvent);
    const child = trace.child('turn-9:actor:researcher:m1');
    trace.finalize();
    const snapshot = trace.snapshot();
    expect(snapshot.principal).toEqual({ subject_id: 'u-7', roles: ['user'], trust_level: 'group_member' });
    expect(snapshot.tool_calls[0]).toMatchObject({ tool_name: 'bash', status: 'denied', policy: 'trust-level' });
    expect(child.snapshot().principal?.trust_level).toBe('group_member');
    expect(formatTurnTrace(snapshot)).toContain('信任级别: group_member');
  });
});

describe('redaction', () => {
  it('redacts secret-named arguments and inline credentials', () => {
    const trace = collector();
    trace.record({
      type: 'tool_call',
      toolName: 'http_request',
      args: { url: 'https://api.example.com', headers: { Authorization: 'Bearer abc.def.ghi' }, api_key: 'k-123' },
      toolUseId: 't1',
    });
    trace.record({
      type: 'tool_failed',
      toolName: 'http_request',
      toolUseId: 't1',
      error: 'request failed with Authorization: Bearer sk-livesecretvalue1234 and password=hunter2',
      durationMs: 1,
    });
    const text = JSON.stringify(trace.snapshot());
    expect(text).not.toContain('abc.def.ghi');
    expect(text).not.toContain('k-123');
    expect(text).not.toContain('sk-livesecretvalue1234');
    expect(text).not.toContain('hunter2');
    expect(text).toContain('[redacted]');
  });

  it('scrubs common token shapes in free text', () => {
    expect(scrubSecrets('token ghp_abcdefghijklmnop123 used')).toBe('token [redacted] used');
    expect(scrubSecrets('{"refresh_token":"1//abc"}')).toBe('{"refresh_token":"[redacted]"}');
    expect(scrubSecrets('plain text stays')).toBe('plain text stays');
  });

  it('masks an open chat-owner claim code (ADR 0060 §3.3 backstop, #1250)', () => {
    expect(scrubSecrets('认领 ABCD2345')).toBe('认领 ABCD2345');
    const unregister = registerChatOwnerClaimCode('ABCD2345');
    try {
      expect(scrubSecrets('认领 ABCD2345')).toBe('认领 ***');
      expect(scrubSecrets('#claim abcd-2345')).toBe('#claim ***');
      expect(scrubSecrets('claim it')).toBe('claim it');
    } finally { unregister(); }
  });

  it('masks a chat-identity bind code by its shape alone (#1250 sandbox-transcript-shared-bind-code)', () => {
    expect(scrubSecrets('绑定 ABCD2345')).toBe('绑定 ***');
    expect(scrubSecrets('/bind abcd-2345')).toBe('/bind ***');
    expect(scrubSecrets('我想绑定 ABCD2345 这个号')).toBe('我想绑定 ABCD2345 这个号');
  });
});

describe('file store', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('keeps only the most recent traces and finds by id or prefix', async () => {
    dir = await mkdtemp(join(tmpdir(), 'zhin-trace-'));
    const file = join(dir, 'data', 'agent-traces', 'recent.json');
    const store = createFileTurnTraceStore(file, { limit: 2 });
    for (const id of ['alpha-1', 'beta-2', 'gamma-3']) {
      const trace = new TurnTraceCollector({ turnId: id, sessionKey: 's' });
      trace.finalize({ status: 'completed' });
      await store.save(trace.snapshot());
    }
    expect((await store.list()).map(trace => trace.turn_id)).toEqual(['beta-2', 'gamma-3']);
    expect((await store.latest())?.turn_id).toBe('gamma-3');
    expect((await store.find('beta'))?.turn_id).toBe('beta-2');
    expect(await store.find('alpha-1')).toBeUndefined();
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(1);
  });

  it('treats a missing or corrupt file as empty', async () => {
    dir = await mkdtemp(join(tmpdir(), 'zhin-trace-'));
    const file = join(dir, 'recent.json');
    const store = createFileTurnTraceStore(file);
    expect(await store.latest()).toBeUndefined();
    await writeFile(file, '{not json');
    expect(await store.list()).toEqual([]);
  });

  it('shows the model without opaque provider graph ids (#1250)', () => {
    const trace = collector();
    trace.record({ type: 'usage', provider: 'services:3f0c9a1e-0000-4000-8000-000000000000', model: 'ag/gemini-3.8-flash', usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } } as TurnEvent);
    trace.record({ type: 'usage', provider: 'openai', model: 'gpt-mini', usage: { promptTokens: 5, completionTokens: 1, totalTokens: 6 } } as TurnEvent);
    trace.finalize();
    const text = formatTurnTrace(trace.snapshot());
    expect(text).toContain('model=ag/gemini-3.8-flash');
    expect(text).not.toContain('services:3f0c9a1e');
    expect(text).toContain('model=openai/gpt-mini');
  });

  it('surfaces model_selection, model_fallbacks, model_fallback_skips, claim_without_tool_call and unexecuted_tool_notice', () => {
    const trace = collector();
    trace.note({
      kind: 'model_selection',
      selection: {
        purpose: 'chat',
        profile_id: 'profiles:1',
        account_id: 'accounts:1',
        model: 'deepseek-v4-flash',
        source: 'adapter',
        source_key: 'qq',
      },
    });
    trace.note({
      kind: 'model_fallback',
      fallback: {
        purpose: 'chat',
        from_profile_id: 'profiles:1',
        from_account_id: 'accounts:1',
        from_model: 'deepseek-v4-flash',
        to_profile_id: 'profiles:2',
        to_account_id: 'accounts:2',
        to_model: 'gpt-6-luna',
        reason: 'timeout',
        phase: 'request',
        notice: '本轮由备用模型回答',
      },
    });
    trace.note({
      kind: 'model_fallback_skipped',
      skip: {
        purpose: 'summary',
        profile_id: 'profiles:1',
        account_id: 'accounts:1',
        model: 'deepseek-v4-flash',
        kind: 'network',
        reason: 'no_fallbacks',
      },
    });
    trace.note({ kind: 'final_reply', text: '我查了一下最新数据，今天晴天。' });
    trace.note({ kind: 'unexecuted_tool_notice', tools: ['schedule_add', 'send_message'], delivered: 'appended' });
    trace.finalize({ status: 'completed' });

    const label = (id: string) => (id === 'accounts:1' ? 'CNB2API' : id === 'accounts:2' ? 'Codex' : undefined);
    const text = formatTurnTrace(trace.snapshot(), { providerLabel: label, timeline: false });
    expect(text).toContain('模型选择: chat → CNB2API · deepseek-v4-flash（来源 adapter:qq）');
    expect(text).toContain('模型回退 1 次');
    expect(text).toContain('chat: CNB2API · deepseek-v4-flash → Codex · gpt-6-luna（timeout，阶段 request）');
    expect(text).toContain('未切换备用模型 1 次');
    expect(text).toContain('summary: CNB2API · deepseek-v4-flash 失败（network），未切换：no_fallbacks');
    expect(text).toContain('⚠ 未调工具却声称已查证:');
    expect(text).toContain('⚠ 未执行工具提示: schedule_add, send_message（已附在回复后）');
  });
});
