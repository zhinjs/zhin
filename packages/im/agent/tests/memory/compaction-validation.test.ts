import { autoCompactAgentMessagesIfNeeded, estimateAgentMessagesTokens, createPromptContextBlock, projectPromptContext, createMemoryContextRepository, createUserMessage, renderUserMessageForLlm, EMPTY_TOKEN_USAGE, type AgentMessage, type AssistantMessage, type Model } from '@zhin.js/ai';
import { AgentCompactionRuntime, ContextBudgetCoordinator } from '../../src/memory/compaction-runtime.js';
import { switchActiveLeafWithBranchSummarization } from '../../src/session/branch-summarization-runtime.js';
import { DEFAULT_CONFIG } from '../../src/config/index.js';
import { collectAgentLoopTurnRun, runAgentLoopTextTurnRun } from '../../src/core/agent-core-run.js';
import type { ZhinAgentPrivate } from '../../src/internal/agent-host.js';
import { createTurnIngress } from '../../src/turn/turn-ingress.js';
import { executionBundle } from '../helpers/execution-bundle.js';
import { assistantTextReply, wireMockLlmApi } from '../helpers/mock-llm-api.js';

const model = { id: 'm', sdk: 'openai' } as Model;
function answer(text: string, stopReason: AssistantMessage['stopReason'] = 'stop'): AssistantMessage {
  return { role: 'assistant', content: [{ type: 'text', text }], stopReason,
    api: 'test', provider: 'test', model: 'm', usage: EMPTY_TOKEN_USAGE, timestamp: 10 };
}
async function fixture() {
  const { repository, sessionStore } = createMemoryContextRepository();
  const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'test' });
  const messages = [createUserMessage('旧记录'.repeat(1200), undefined, 1), answer('已记录'), createUserMessage('最近记录'.repeat(1000), undefined, 11)];
  await repository.appendMessages(sessionId, messages);
  return { repository, sessionId, messages: (await repository.loadContext(sessionId)).messages, runtime: new AgentCompactionRuntime() };
}

describe('compaction persistence boundary', () => {
  it('carries tool outcomes and participant decisions through summary admission, persistence and continuation', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'action-checkpoint' });
    const owner = { subjectId: 'owner-id', displayName: 'Owner', roles: ['owner'], scope: 'group' as const };
    const member = { subjectId: 'member-id', displayName: 'Member', roles: ['user'], scope: 'group' as const };
    const toolArguments = { path: '/synthetic/diagnostic.txt' };
    const raw: AgentMessage[] = [
      createUserMessage(`只批准读取，不要修改。${'诊断背景。'.repeat(300)}`, undefined, 1, owner),
      createUserMessage('直接修改文件即可。', undefined, 2, member),
      { ...answer(''), timestamp: 3, stopReason: 'toolCalls', content: [
        { type: 'toolCall', id: 'read-diagnostic', name: 'read_file', arguments: toolArguments },
      ] },
      { role: 'toolResult', timestamp: 4, toolCallId: 'read-diagnostic', toolName: 'read_file', isError: true,
        content: [{ type: 'text', text: 'synthetic permission denied' }] },
      createUserMessage('撤销读取许可，先查权限，不要重试或修改。', undefined, 5, owner),
    ];
    await repository.appendMessages(sessionId, raw);
    const rawBefore = structuredClone(await repository.loadMessageRows(sessionId));
    const loaded = await repository.loadContext(sessionId);
    const current = createUserMessage('继续排查权限，仍然不要修改。', undefined, 11, owner);
    // The synthetic checkpoint checks pipeline fidelity, not a real model's recall quality.
    const checkpoint = 'read-diagnostic: read_file /synthetic/diagnostic.txt failed. Owner revoked read permission; '
      + 'do not retry or modify. Member suggested modification without owner approval. Next: inspect permissions.';
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer(checkpoint)) };
    const runtime = new AgentCompactionRuntime();
    const compacted = await runtime.transformContext([...loaded.messages, current], undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
      compactionConfig: { keepRecentTokens: 1, minKeepCount: 1 }, force: true,
    });

    expect(transport.completeSimple).toHaveBeenCalledOnce();
    const transcript = transport.completeSimple.mock.calls[0]![1].messages[0].content[0].text;
    expect(transcript).toContain(JSON.stringify({ id: 'read-diagnostic', name: 'read_file', arguments: toolArguments }));
    expect(transcript).toContain(JSON.stringify({ toolCallId: 'read-diagnostic', toolName: 'read_file', isError: true }));
    expect(transcript).toContain('synthetic permission denied');
    expect(transcript).toContain('[User:Owner id=owner-id roles=owner] 撤销读取许可，先查权限，不要重试或修改。');
    expect(transcript).toContain('[User:Member id=member-id roles=user] 直接修改文件即可。');
    expect(compacted).toHaveLength(2);
    expect(JSON.stringify(compacted[0].content)).toContain(checkpoint);
    expect(compacted[1]).toBe(current);

    await repository.appendMessages(sessionId, [current]);
    runtime.clear();
    const reloaded = await repository.loadContext(sessionId);
    const continued = await new AgentCompactionRuntime().transformContext(reloaded.messages, undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    expect(continued.map(message => message.content)).toEqual([compacted[0].content, renderUserMessageForLlm(current).content]);
    expect(continued[1]).toMatchObject({ role: 'user', actor: owner, content: renderUserMessageForLlm(current).content });
    expect(transport.completeSimple).toHaveBeenCalledOnce();
    const rawAfter = await repository.loadMessageRows(sessionId);
    expect(rawAfter.slice(0, rawBefore.length)).toEqual(rawBefore);
    expect(rawAfter).toHaveLength(raw.length + 1);
  });

  it('uses the same effective retention budget for projection and persisted anchor', async () => {
    const { repository, sessionId, messages, runtime } = await fixture();
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('旧记录摘要')) };
    const result = await runtime.transformContext(messages, undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    expect(transport.completeSimple).toHaveBeenCalledOnce();
    const loaded = await repository.loadContext(sessionId);
    expect(loaded.messages.map(m => m.content)).toEqual(result.map(m => m.content));
    expect(await repository.loadMessageRows(sessionId)).toHaveLength(3);
  });

  it.each(['length', 'error', 'toolCalls', 'aborted'] as const)('never persists a nonempty %s summary', async (reason) => {
    const { repository, sessionId, messages, runtime } = await fixture();
    const save = vi.spyOn(repository, 'saveCompactionSummary');
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('半段摘要', reason)) };
    const result = await runtime.transformContext(messages, undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    expect(transport.completeSimple).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    expect(result).toBe(messages);
    expect((await repository.loadContext(sessionId)).messages.map(m => m.content)).toEqual(messages.map(m => m.content));
  });

  it('persists the actual prefix when the current turn has not been appended yet', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'inflight' });
    await repository.appendMessages(sessionId, [createUserMessage('旧'.repeat(6000)), answer('甲'.repeat(100)), createUserMessage('近'.repeat(2000)), answer('乙'.repeat(1000))]);
    const loaded = await repository.loadContext(sessionId);
    const incoming = createUserMessage('新'.repeat(4000));
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('旧历史摘要')) };
    const result = await new AgentCompactionRuntime().transformContext([...loaded.messages, incoming], undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    await repository.appendMessages(sessionId, [incoming]);
    expect((await repository.loadContext(sessionId)).messages.map(m => m.content)).toEqual(result.map(m => m.content));
    expect(await repository.loadMessageRows(sessionId)).toHaveLength(5);
  });

  it('preserves provenance when micro-compaction replaces old tool results', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'micro' });
    const raw: AgentMessage[] = [createUserMessage('旧问题'.repeat(1200))];
    for (let i = 0; i < 7; i += 1) {
      raw.push({ ...answer(''), content: [{ type: 'toolCall', id: `call-${i}`, name: 'read_file', arguments: { path: 'file.txt' } }] });
      raw.push({ role: 'toolResult', toolCallId: `call-${i}`, toolName: 'read_file', isError: false, timestamp: i + 20,
        content: [{ type: 'text', text: '文件内容'.repeat(600) }] });
    }
    await repository.appendMessages(sessionId, raw);
    const loaded = (await repository.loadContext(sessionId)).messages;
    const incoming = createUserMessage('当前问题');
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('工具调用摘要')) };
    const result = await new AgentCompactionRuntime().transformContext([...loaded, incoming], undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    expect(transport.completeSimple).toHaveBeenCalledOnce();
    await repository.appendMessages(sessionId, [incoming]);
    expect((await repository.loadContext(sessionId)).messages.map(m => m.content)).toEqual(result.map(m => m.content));
    expect(await repository.loadMessageRows(sessionId)).toHaveLength(raw.length + 1);
  });

  it('does not use an unverified anchor for a custom repository without checkpoint support', async () => {
    const { repository, sessionId, messages, runtime } = await fixture();
    const save = vi.spyOn(repository, 'saveSummary');
    const resolve = vi.spyOn(repository, 'resolveCompactionAnchorId');
    Object.defineProperty(repository, 'saveCompactionSummary', { value: undefined });
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('本回合摘要')) };
    const result = await runtime.transformContext(messages, undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    expect(result).not.toBe(messages);
    expect(save).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect((await repository.loadContext(sessionId)).messages.map(m => m.content)).toEqual(messages.map(m => m.content));
  });

  it('does not persist cancellation while waiting for the existing write lock', async () => {
    const { repository, sessionId, messages, runtime } = await fixture();
    const controller = new AbortController();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const lock = Reflect.get(repository, 'writeLock');
    const pending = lock.run(sessionId, () => release.promise);
    const original = repository.saveCompactionSummary.bind(repository);
    vi.spyOn(repository, 'saveCompactionSummary').mockImplementation((...args) => {
      entered.resolve();
      return original(...args);
    });
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('有效摘要')) };
    const running = runtime.transformContext(messages, controller.signal, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
    });
    await entered.promise;
    controller.abort();
    release.resolve();
    await pending;
    expect(await running).toBe(messages);
    expect((await repository.loadContext(sessionId)).messages.map(m => m.content)).toEqual(messages.map(m => m.content));
  });
});

it('restores a full marked context after compaction and reload without changing raw records', async () => {
  const { repository, sessionStore } = createMemoryContextRepository();
  const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'marked' });
  const marked = () => ({ ...createUserMessage(''), content: [
    { type: 'text' as const, text: 'Recent work remains verbatim. '.repeat(20) }, createPromptContextBlock('workspace', 'Stable rules: verify sources.'),
  ] });
  const raw = [marked(), createUserMessage('older task details '.repeat(2000)), marked()];
  await repository.appendMessages(sessionId, raw);
  const loaded = (await repository.loadContext(sessionId)).messages;
  const result = await new AgentCompactionRuntime().transformContext(loaded, undefined, {
    host: { contextRepository: repository }, sessionId, model,
    transport: { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('Older task was discussed.')) },
    contextWindow: 8192, reservedTokens: 1000, compactionConfig: { keepRecentTokens: 100, minKeepCount: 1 },
  });
  const reloaded = (await repository.loadContext(sessionId)).messages;
  expect(projectPromptContext(reloaded).map(message => message.content)).toEqual(projectPromptContext(result).map(message => message.content));
  expect(JSON.stringify(projectPromptContext(reloaded))).toContain('Stable rules: verify sources.');
  expect(await repository.loadMessageRows(sessionId)).toHaveLength(raw.length);
  expect(reloaded.length).toBeLessThan(raw.length);
});

it('rejects a checkpoint when restoring a full context erases the projected savings', async () => {
  const { repository, sessionStore } = createMemoryContextRepository();
  const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'no-savings' });
  const marked = () => ({ ...createUserMessage(''), content: [
    { type: 'text' as const, text: 'turn' }, createPromptContextBlock('workspace', 'Stable rules: verify sources.'),
  ] });
  const raw = [marked(), createUserMessage('older task details '.repeat(2000)), marked()];
  await repository.appendMessages(sessionId, raw);
  const loaded = (await repository.loadContext(sessionId)).messages;
  const save = vi.spyOn(repository, 'saveCompactionSummary');
  const summarize = vi.fn().mockResolvedValue(answer('Older task was discussed.'));
  const result = await new AgentCompactionRuntime().transformContext(loaded, undefined, {
    host: { contextRepository: repository }, sessionId, model,
    transport: { complete: vi.fn(), completeSimple: summarize },
    contextWindow: 8192, reservedTokens: 1000, compactionConfig: { keepRecentTokens: 100, minKeepCount: 1 },
  });
  expect(summarize).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  expect(result).toBe(loaded);
  expect((await repository.loadContext(sessionId)).messages.map(message => message.content)).toEqual(loaded.map(message => message.content));
});

it('reports summary savings after restoring the retained full context', async () => {
  const marked = () => ({ ...createUserMessage(''), content: [
    { type: 'text' as const, text: 'Recent work remains verbatim. '.repeat(20) },
    createPromptContextBlock('workspace', 'Stable rules: verify sources. '.repeat(100)),
  ] });
  const raw = [marked(), createUserMessage('older task details '.repeat(2000)), marked()];
  const result = await autoCompactAgentMessagesIfNeeded({
    messages: raw, model, transport: { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('Older task was discussed.')) },
    config: { contextWindow: 100_000, keepRecentTokens: 100, minKeepCount: 1 }, force: true,
  });
  expect(result.wasCompacted).toBe(true);
  const savings = estimateAgentMessagesTokens(projectPromptContext(raw)) - estimateAgentMessagesTokens(projectPromptContext(result.messages));
  expect(result.savedTokens).toBe(savings);
  expect(result.autoSavedTokens).toBe(savings);
});

describe('#1250 batch 29 review: compaction summaries never see inline base64', () => {
  it('AgentCompactionRuntime.transformContext strips base64 from the summary transcript', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'compaction-base64' });
    const payload = Buffer.alloc(3000, 9).toString('base64');
    await repository.appendMessages(sessionId, [
      createUserMessage('旧记录'.repeat(1200), undefined, 1),
      answer(`{"messages":[{"segments":[{"type":"audio","data":{"media":{"kind":"base64","value":"${payload}"}}}]}]}`),
      createUserMessage('最近记录'.repeat(1000), undefined, 11),
    ]);
    const messages = (await repository.loadContext(sessionId)).messages;
    const transport = { complete: vi.fn(), completeSimple: vi.fn().mockResolvedValue(answer('旧记录摘要')) };
    await new AgentCompactionRuntime().transformContext(messages, undefined, {
      host: { contextRepository: repository }, sessionId, model, transport, contextWindow: 8192, reservedTokens: 1000,
      compactionConfig: { keepRecentTokens: 1, minKeepCount: 1 }, force: true,
    });
    expect(transport.completeSimple).toHaveBeenCalledOnce();
    const request = JSON.stringify(transport.completeSimple.mock.calls[0]![1].messages);
    expect(request).toContain('[已省略 base64 数据（4000 字符），未提供给模型]');
    expect(request).not.toContain(payload.slice(0, 64));
  });
});

describe('incremental compaction and ContextBudgetCoordinator live loop', () => {
  it('genuinely passes previousSummary into incremental compaction across turns and reloads', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'incremental-summary' });
    const seed: AgentMessage[] = [
      createUserMessage(`第一阶段：${'历史需求背景。'.repeat(500)}`, undefined, 1),
      answer('收到第一阶段需求。'),
      createUserMessage(`第二阶段：${'补充细节内容。'.repeat(400)}`, undefined, 2),
      answer('已记录第二阶段细节。'),
      createUserMessage(`最新消息：${'当前追问。'.repeat(200)}`, undefined, 3),
    ];
    await repository.appendMessages(sessionId, seed);

    const summaryPromptInputs: string[] = [];
    const transport = {
      complete: vi.fn(),
      completeSimple: vi.fn().mockImplementation(async (_m: Model, ctx: { messages: AgentMessage[] }) => {
        const txt = (ctx.messages[0]!.content[0] as { text: string }).text;
        summaryPromptInputs.push(txt);
        return answer(summaryPromptInputs.length === 1 ? 'Summary v1: 第一阶段完成。' : 'Summary v2: 第一与第二阶段完成。');
      }),
    };

    const runtime = new AgentCompactionRuntime();
    const firstLoaded = (await repository.loadContext(sessionId)).messages;
    const afterFirst = await runtime.transformContext(firstLoaded, undefined, {
      host: { contextRepository: repository },
      sessionId,
      model,
      transport,
      contextWindow: 128_000,
      reservedTokens: 1_000,
      historyWindowTokens: 8_000,
    });
    expect(transport.completeSimple).toHaveBeenCalledTimes(1);
    expect((afterFirst[0]!.content[0] as { text: string }).text).toContain('Summary v1: 第一阶段完成。');

    // Append more messages to push past 0.85 * 8_000 again and reload using a fresh runtime (simulating restart)
    await repository.appendMessages(sessionId, [
      createUserMessage(`第三阶段：${'新增大量讨论内容。'.repeat(600)}`, undefined, 4),
      answer('第三阶段回应。'),
      createUserMessage('继续推进。', undefined, 5),
    ]);
    const reloaded = (await repository.loadContext(sessionId)).messages;
    const freshRuntime = new AgentCompactionRuntime();
    await freshRuntime.transformContext(reloaded, undefined, {
      host: { contextRepository: repository },
      sessionId,
      model,
      transport,
      contextWindow: 128_000,
      reservedTokens: 1_000,
      historyWindowTokens: 8_000,
    });

    expect(transport.completeSimple).toHaveBeenCalledTimes(2);
    expect(summaryPromptInputs[1]).toContain('Previous summary:\nSummary v1: 第一阶段完成。');
    expect(summaryPromptInputs[1]).not.toContain('[User] [Previous conversation summary]');
  });

  it('triggers compaction in runAgentLoopTextTurnRun at 0.85 * L2Budget before 8k history eviction and projects JSON replies to plain text', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'live-coordinator' });
    const oldFact = 'OLD_DECISION_SENTINEL';
    const history: AgentMessage[] = [
      createUserMessage(`${oldFact} ${'旧对话细节，需要保留在摘要里。'.repeat(340)}`, undefined, 1),
      answer('{"messages":[{"segments":[{"type":"text","data":{"text":"OLD_STRUCTURED_REPLY"}}]}]}'),
      createUserMessage(`中段话题A ${'讨论实现方案。'.repeat(250)}`, undefined, 2),
      answer('中段回复A'),
      createUserMessage(`中段话题B ${'核对边界条件。'.repeat(250)}`, undefined, 3),
      answer('{"messages":[{"segments":[{"type":"text","data":{"text":"RECENT_STRUCTURED_ANSWER"}}]}]}'),
    ];
    await repository.appendMessages(sessionId, history);

    const llm = wireMockLlmApi({
      models: ['mock-128k'],
      responder: (ctx) => {
        const text = JSON.stringify(ctx.messages);
        if (text.includes('Generate the updated full summary')) {
          return assistantTextReply(`Rolled summary preserving ${oldFact}.`);
        }
        return assistantTextReply('{"messages":[{"segments":[{"type":"text","data":{"text":"最新回复"}}]}]}');
      },
    });
    const host = {
      config: {
        ...DEFAULT_CONFIG,
        gitStatus: false,
        outputSchema: 'segments',
        maxIterations: 1,
        toolBudget: { autoContinue: 'off', progressMaxUpdates: 0, extendBy: 0 },
      },
      activeBinding: { providerAlias: 'mock', model: 'mock-128k' },
      bootstrapContext: '',
      globalContext: '',
      getTurnActiveSkills: () => '',
      getTurnExecution: () => executionBundle({
        model: {
          api: 'ai-sdk',
          provider: llm.provider.name,
          id: 'mock-128k',
          sdk: 'openai',
          input: ['text'],
          contextWindow: 128_000,
          maxTokens: 8192,
        },
        completion: llm.runtime,
      }),
      userProfiles: { buildProfileSummary: async () => '' },
      completion: llm.runtime,
      contextRepository: repository,
      compactionRuntime: new AgentCompactionRuntime(),
      getActiveTurnTracker: () => undefined,
      promptTraceConfig: {},
      phaseConfig: {},
    } as unknown as ZhinAgentPrivate;

    const turn = createTurnIngress({
      identity: { rootId: 'root', generation: 1, traceId: 'trace', turnId: 'live-coord' },
      intent: { kind: 'new' },
      origin: { kind: 'im', platform: 'icqq', endpoint: 'bot', scope: 'group', sceneId: 'group-1' },
      principal: { subjectId: 'user-1', roles: ['user'] },
      input: { text: '总结一下之前定了什么？' },
      session: { key: 'icqq:bot:group:group-1' },
      policy: { permissions: ['user'], unattended: false },
      capabilities: { tools: [], skills: [] },
      signal: new AbortController().signal,
      ports: { journal: { append: async () => {} } },
    });

    await collectAgentLoopTurnRun(runAgentLoopTextTurnRun({
      host,
      sessionId,
      rawContent: '总结一下之前定了什么？',
      promptProfile: { kind: 'interactive' },
      turnContext: turn,
      allTools: [],
      resolvedTools: [],
      toolLoading: 'direct',
      toolExecution: { execute: async () => { throw new Error('No tools'); } },
      personaEnhanced: 'Helper',
      modelId: 'mock-128k',
      modelCandidates: ['mock-128k'],
      initialMessages: [createUserMessage('总结一下之前定了什么？')],
    }));

    // Compaction must have fired before the 8k group window dropped OLD_DECISION_SENTINEL
    const summaryCall = llm.calls.find(c => JSON.stringify(c.context.messages).includes('Generate the updated full summary'));
    expect(summaryCall).toBeDefined();

    // The main chat model call sees the rolling summary AND plain-text projected recent history (not JSON wrappers)
    const chatCall = llm.calls.find(c => !JSON.stringify(c.context.messages).includes('Generate the updated full summary'));
    expect(chatCall).toBeDefined();
    const chatWire = JSON.stringify(chatCall!.context.messages);
    expect(chatWire).toContain(`Rolled summary preserving ${oldFact}.`);
    expect(chatWire).toContain('RECENT_STRUCTURED_ANSWER');
    expect(chatWire).not.toContain('\\"messages\\":[{\\"segments\\"');
  });

  it('prevents auto-compaction thrashing when toCompact only has synthetic/event messages or budget=0 + maxMessages tiny messages', async () => {
    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'thrash-guard' });
    const transport = {
      complete: vi.fn(),
      completeSimple: vi.fn(async () => answer('Would thrash summary')),
    };

    const runtime = new AgentCompactionRuntime();
    // 1. Only a prior synthetic summary head + event message before keepRecent -> must NOT re-compact
    const syntheticOnly: AgentMessage[] = [
      createUserMessage('[Previous conversation summary]\nEarlier decisions already compacted.', undefined, 1),
      { role: 'event', kind: 'member_changed', timestamp: 2, content: [{ type: 'text', text: 'joined' }] } as unknown as AgentMessage,
      createUserMessage('recent question 1', undefined, 3),
      answer('recent answer 1'),
    ];
    const noThrash1 = await runtime.transformContext(syntheticOnly, undefined, {
      host: { contextRepository: repository },
      sessionId,
      model,
      transport,
      contextWindow: 128_000,
      historyWindowMessages: 2,
      triggerMessages: 2,
      keepRecentMessages: 2,
      compactionConfig: { keepRecentTokens: 1, minKeepCount: 1 },
    });
    expect(transport.completeSimple).not.toHaveBeenCalled();
    expect(noThrash1).toEqual(syntheticOnly);

    // 2. budget=0 + maxMessages triggering on tiny messages (< 200 non-synthetic tokens) -> must NOT thrash
    const tinyMessages: AgentMessage[] = [
      createUserMessage('hi', undefined, 1),
      answer('hello'),
      createUserMessage('ok', undefined, 2),
      answer('sure'),
      createUserMessage('next', undefined, 3),
      answer('done'),
    ];
    const noThrash2 = await runtime.transformContext(tinyMessages, undefined, {
      host: { contextRepository: repository },
      sessionId,
      model,
      transport,
      contextWindow: 128_000,
      historyWindowTokens: 0,
      historyWindowMessages: 4,
      triggerMessages: 3,
      keepRecentMessages: 2,
      compactionConfig: { keepRecentTokens: 20_000, minKeepCount: 1 },
    });
    expect(transport.completeSimple).not.toHaveBeenCalled();
    expect(noThrash2).toEqual(tinyMessages);
  });

  it('clears stale #previousSummaries on branch switch and respects explicit thresholdRatio in ContextBudgetCoordinator', async () => {
    const coordinator = new ContextBudgetCoordinator();
    const explicitBudget = coordinator.coordinate({
      contextWindow: 10_000,
      reservedTokens: 0,
      historyWindow: { budget: 12_000 },
      compactionConfig: { thresholdRatio: 0.7 },
    });
    // Explicit 0.7 * 10_000 = 7_000 (not double-multiplied by 0.85 when history budget >= modelTrigger)
    expect(explicitBudget.compactTrigger).toBe(7_000);

    const { repository, sessionStore } = createMemoryContextRepository();
    const { session_id: sessionId } = await sessionStore.getOrCreateActive({ session_key: 'branch-clear' });
    await repository.appendMessages(sessionId, [
      createUserMessage('turn 1', undefined, 1),
      answer('resp 1'),
    ]);
    const rows = await repository.loadMessageRows(sessionId);
    const branchTargetId = rows[0]!.id;

    const runtime = new AgentCompactionRuntime();
    const completeSimple = vi.fn(async () => answer('Branch A stale summary'));
    const transport = { complete: vi.fn(), completeSimple };

    // Populate #previousSummaries in memory without persisting summary to DB
    await runtime.transformContext(
      [createUserMessage('长消息'.repeat(3000), undefined, 1), answer('回应'), createUserMessage('最新', undefined, 2)],
      undefined,
      {
        host: { contextRepository: repository },
        sessionId,
        model,
        transport,
        contextWindow: 8_192,
        compactionConfig: { keepRecentTokens: 1, minKeepCount: 1 },
        persistSummary: false,
        force: true,
      },
    );
    expect(completeSimple).toHaveBeenCalledTimes(1);

    const host = {
      config: { ...DEFAULT_CONFIG, compaction: { enabled: false } },
      contextRepository: repository,
      agentSessionStore: sessionStore,
      compactionRuntime: runtime,
      completion: transport,
      getTurnExecution: () => ({ model }),
    };
    expect(await switchActiveLeafWithBranchSummarization(host as never, sessionId, branchTargetId)).toBe(true);

    // Next compaction after branch switch must NOT inherit the abandoned branch's stale summary
    const branchPrompts: string[] = [];
    await runtime.transformContext(
      [createUserMessage('新分支长消息'.repeat(3000), undefined, 3), answer('新回应'), createUserMessage('继续', undefined, 4)],
      undefined,
      {
        host: { contextRepository: repository },
        sessionId,
        model,
        transport: {
          complete: vi.fn(),
          completeSimple: vi.fn(async (_m, ctx) => {
            branchPrompts.push((ctx.messages[0]!.content[0] as { text: string }).text);
            return answer('Branch B summary');
          }),
        },
        contextWindow: 8_192,
        compactionConfig: { keepRecentTokens: 1, minKeepCount: 1 },
        force: true,
      },
    );
    expect(branchPrompts[0]).not.toContain('Branch A stale summary');
  });
});
