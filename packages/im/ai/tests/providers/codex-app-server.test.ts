import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexAppServerProvider, createCodexAppServerExecution, createCodexAppServerProvider, classifyTurnError, type CodexAppServerTestHooks } from '../../src/providers/codex-app-server.js';
import { denyServerRequest } from '../../src/providers/codex-app-server-client.js';
import { ProviderResponseError } from '../../src/llm/provider-error-facts.js';
import { builtinAiProviders } from '../../src/providers/index.js';

const stub = join(dirname(fileURLToPath(import.meta.url)), 'fake-codex-app-server.mjs');
let dir: string;
let log: string;
const disposers: Array<() => void | Promise<void>> = [];
const hooks: CodexAppServerTestHooks = { baseBackoffMs: 5, requestTimeoutMs: 3000 };
const provider = createCodexAppServerProvider(hooks);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zhin-codex-test-'));
  log = join(dir, 'log.jsonl');
  process.env.STUB_LOG = log;
  process.env.STUB_CRASH_MARKER = join(dir, 'crashed');
});
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  delete process.env.STUB_MODE; delete process.env.STUB_LOG; delete process.env.STUB_CRASH_MARKER;
  rmSync(dir, { recursive: true, force: true });
});

const received = (): any[] => { try { return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { return []; } };
const methods = (name: string) => received().filter(message => message.method === name);

function execution(options: Record<string, unknown> = {}, extra: { sessionKey?: string | null; parameters?: Record<string, unknown>; modelInput?: string[] } = {}) {
  const parsed = codexAppServerProvider.serviceSchema.parse({ command: process.execPath, args: [stub], ...options });
  const sessionKey = extra.sessionKey === null ? undefined : extra.sessionKey ?? 's1';
  const created = createCodexAppServerExecution({
    binding: {
      graphRevision: 1,
      service: { id: 'svc', rootId: 'r', ownerId: 'o', revision: 1, driver: { id: 'codex-app-server', owner: 'x', contractVersion: '1' }, options: parsed, models: {} },
      account: { id: 'acc', rootId: 'r', ownerId: 'o', revision: 1, serviceId: 'svc', incarnation: 'i1', authentication: { method: 'none' } },
      profile: { id: 'p', rootId: 'r', ownerId: 'o', revision: 1, accountId: 'acc', model: 'gpt-fake', parameters: extra.parameters ?? {} },
      model: { id: 'gpt-fake', kinds: ['language'], protocol: 'codex-app-server', input: (extra.modelInput ?? ['text']) as any },
    },
    credentials: undefined as any, resources: undefined as any, fetch: globalThis.fetch,
    context: { rootId: 'r', ownerId: 'o', hostOwnerId: 'h', operationId: 'op', ...(sessionKey ? { sessionKey } : {}) },
    signal: new AbortController().signal,
  }, hooks);
  disposers.push(() => created.dispose?.());
  return created;
}
const user = (text: string, media?: unknown[]) => ({ role: 'user', timestamp: 1, content: [{ type: 'text', text }], ...(media ? { media } : {}) }) as any;
const assistant = (text: string) => ({ role: 'assistant', timestamp: 2, content: [{ type: 'text', text }] }) as any;
const request = (messages: any[], system = 'You are zhin.') => ({ context: { systemPrompt: system, messages } }) as any;
const signal = () => new AbortController().signal;

describe('codex-app-server provider', () => {
  it('is registered as a keyless local-process driver with a compliance notice', () => {
    const driver = builtinAiProviders.find(item => item.id === 'codex-app-server')!;
    expect(driver.authentication.methods).toEqual(['none']);
    expect(driver.targets({} as any)).toEqual({ authentication: [], inference: [] });
    expect(driver.support?.notice).toContain('codex login');
  });

  it('validates service options strictly and defaults to the openai provider with a chat-only feature set', () => {
    const options = codexAppServerProvider.serviceSchema.parse({});
    expect(options).toMatchObject({ command: 'codex', modelProvider: 'openai', maxConcurrency: 2 });
    expect(options.disabledFeatures).toContain('shell_tool');
    expect(() => codexAppServerProvider.serviceSchema.parse({ apiKey: 'x' })).toThrow();
  });

  it('performs the handshake, streams deltas, maps usage and starts a read-only never-approve thread', async () => {
    const run = execution();
    const events: any[] = [];
    for await (const event of await run.language!.stream({ request: request([user('hello')]), signal: signal() })) events.push(event);
    expect(events.filter(event => event.type === 'text_delta').map(event => event.text)).toEqual(['echo(1):', ' ', 'hello']);
    const done = events.at(-1);
    expect(done.type).toBe('done');
    expect(done.message).toMatchObject({ role: 'assistant', api: 'codex-app-server', provider: 'svc', model: 'gpt-fake', stopReason: 'stop' });
    expect(done.message.content).toEqual([{ type: 'text', text: 'echo(1): hello' }]);
    expect(done.message.usage).toMatchObject({ input: 15, cacheRead: 5, output: 7, reasoning: 2, totalTokens: 27 });
    const order = received().map(message => message.method).filter(Boolean);
    expect(order.slice(0, 5)).toEqual(['initialize', 'initialized', 'account/read', 'thread/start', 'turn/start']);
    expect(methods('initialize')[0].params.clientInfo.name).toBe('zhin');
    expect(methods('account/read')[0].params).toEqual({ refreshToken: false });
    const thread = methods('thread/start')[0].params;
    expect(thread).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true, baseInstructions: 'You are zhin.', modelProvider: 'openai', model: 'gpt-fake' });
    expect(methods('turn/start')[0].params).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } });
  });

  it('passes the chat-only feature switches and provider override on the command line', async () => {
    const run = execution();
    await run.language!.generate({ request: request([user('hi')]), signal: signal() });
    const argv: string[] = received().find(entry => entry.argv)!.argv;
    expect(argv.slice(0, 2)).toEqual(['-c', 'model_provider="openai"']);
    expect(argv).toContain('--disable');
    expect(argv[argv.indexOf('shell_tool') - 1]).toBe('--disable');
    expect(argv.slice(-3)).toEqual(['app-server', '--listen', 'stdio://']);
    expect(methods('initialize')).toHaveLength(1);
  });

  it('reuses one thread per conversation and only sends the new messages', async () => {
    const run = execution();
    const first = await run.language!.generate({ request: request([user('one')]), signal: signal() });
    await run.language!.generate({ request: request([user('one'), assistant(first.content[0]!.type === 'text' ? first.content[0].text : ''), user('two')]), signal: signal() });
    expect(methods('thread/start')).toHaveLength(1);
    const turns = methods('turn/start');
    expect(turns).toHaveLength(2);
    expect(turns[1].params.threadId).toBe(turns[0].params.threadId);
    expect(turns[1].params.input[0].text).toBe('two');
  });

  it('starts a new thread with the transcript when the system prompt changes or another conversation starts', async () => {
    const run = execution();
    await run.language!.generate({ request: request([user('a')], 'prompt A'), signal: signal() });
    await run.language!.generate({ request: request([user('a'), assistant('x'), user('b')], 'prompt B'), signal: signal() });
    expect(methods('thread/start')).toHaveLength(2);
    expect(methods('turn/start')[1].params.input[0].text).toContain('[conversation so far]\nUser: a\nAssistant: x');
  });

  it('keeps the volatile scene tail out of the thread instructions', async () => {
    const run = execution();
    await run.language!.generate({ request: { context: { systemPrompt: 'STABLE|scene now', systemPromptCacheBreakpoint: 7, messages: [user('q')] } } as any, signal: signal() });
    expect(methods('thread/start')[0].params.baseInstructions).toBe('STABLE|');
    expect(methods('turn/start')[0].params.input[0].text).toContain('scene now');
  });

  it('declines every approval request and never grants anything', async () => {
    process.env.STUB_MODE = 'approval';
    const run = execution();
    const message = await run.language!.generate({ request: request([user('run it')]), signal: signal() });
    expect(message.content[0]).toMatchObject({ type: 'text' });
    const replies = received().filter(entry => entry.id === 9000);
    expect(replies).toEqual([{ id: 9000, result: { decision: 'decline' } }]);
    expect(denyServerRequest('item/permissions/requestApproval')).toEqual({ result: { permissions: {} } });
    expect(denyServerRequest('applyPatchApproval')).toEqual({ result: { decision: 'denied' } });
    expect(denyServerRequest('mcpServer/elicitation/request')).toEqual({ result: { action: 'decline' } });
    expect('error' in denyServerRequest('account/chatgptAuthTokens/refresh')).toBe(true);
  });

  it('tells the owner to run codex login when the CLI has no account', async () => {
    process.env.STUB_MODE = 'noauth';
    const run = execution();
    await expect(run.language!.generate({ request: request([user('hi')]), signal: signal() })).rejects.toMatchObject({
      message: expect.stringContaining('codex login'), classification: { kind: 'auth', credential: true },
    });
    expect(methods('thread/start')).toHaveLength(0);
  });

  it('maps usage-limit failures to the quota error so purpose fallbacks apply', async () => {
    process.env.STUB_MODE = 'quota';
    const run = execution();
    const error = await run.language!.generate({ request: request([user('hi')]), signal: signal() }).catch(reason => reason);
    expect(error).toBeInstanceOf(ProviderResponseError);
    expect(error.classification).toMatchObject({ kind: 'quota_exhausted', retryable: false });
    expect(classifyTurnError({ message: 'x', codexErrorInfo: 'serverOverloaded' }).classification.kind).toBe('server');
    expect(classifyTurnError({ message: 'x', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } }).classification).toMatchObject({ kind: 'network', status: 502 });
  });

  it('interrupts the turn on timeout and forgets the thread', async () => {
    process.env.STUB_MODE = 'hang';
    const run = execution({}, { parameters: { requestTimeoutMs: 150 } });
    const error = await run.language!.generate({ request: request([user('slow')]), signal: signal() }).catch(reason => reason);
    expect(error.classification).toMatchObject({ kind: 'timeout' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(methods('turn/interrupt')).toHaveLength(1);
    expect(methods('turn/interrupt')[0].params).toEqual({ threadId: 'thread-1', turnId: 'turn-1' });
  });

  it('cancels through the caller signal', async () => {
    process.env.STUB_MODE = 'hang';
    const run = execution();
    const controller = new AbortController();
    const pending = run.language!.generate({ request: request([user('slow')]), signal: controller.signal }).catch(reason => reason);
    for (let i = 0; i < 100 && methods('turn/start').length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
    await new Promise(resolve => setTimeout(resolve, 150)); // let the turn id arrive
    controller.abort();
    const error = await pending;
    expect(error.classification.kind).toBe('aborted');
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(methods('turn/interrupt')).toHaveLength(1);
  });

  it('interrupts the turn even when cancelled before turn/start responds', async () => {
    process.env.STUB_MODE = 'delay-start';
    const run = execution();
    const controller = new AbortController();
    const pending = run.language!.generate({ request: request([user('slow-start')]), signal: controller.signal }).catch(reason => reason);
    for (let i = 0; i < 100 && methods('turn/start').length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 15));
    controller.abort();
    const error = await pending;
    expect(error.classification.kind).toBe('aborted');
    for (let i = 0; i < 40 && methods('turn/interrupt').length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 25));
    expect(methods('turn/interrupt')).toHaveLength(1);
    expect(methods('turn/interrupt')[0].params).toEqual({ threadId: 'thread-1', turnId: 'turn-1' });
  });

  it('enforces firstChunkTimeoutMs when no chunk arrives', async () => {
    process.env.STUB_MODE = 'hang';
    const run = execution({}, { parameters: { firstChunkTimeoutMs: 120 } });
    const error = await run.language!.generate({ request: request([user('no-first')]), signal: signal() }).catch(reason => reason);
    expect(error.classification).toMatchObject({ kind: 'timeout', retryable: true });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(methods('turn/interrupt')).toHaveLength(1);
  });

  it('enforces chunkTimeoutMs when streaming stalls after the first chunk', async () => {
    process.env.STUB_MODE = 'stall-mid';
    const run = execution({}, { parameters: { firstChunkTimeoutMs: 500, chunkTimeoutMs: 120 } });
    const error = await run.language!.generate({ request: request([user('stall')]), signal: signal() }).catch(reason => reason);
    expect(error.classification).toMatchObject({ kind: 'timeout', retryable: true });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(methods('turn/interrupt')).toHaveLength(1);
  });

  it('restarts the child process after it dies and recovers on the next call', async () => {
    process.env.STUB_MODE = 'crash-once';
    const run = execution();
    const failed = await run.language!.generate({ request: request([user('boom')]), signal: signal() }).catch(reason => reason);
    expect(failed.classification).toMatchObject({ kind: 'network', retryable: true });
    const message = await run.language!.generate({ request: request([user('again')]), signal: signal() });
    expect(message.content[0]).toMatchObject({ type: 'text' });
    expect(methods('initialize')).toHaveLength(2);
  });

  it('limits concurrent turns on the shared process', async () => {
    const run = execution({ maxConcurrency: 1 });
    const results = await Promise.all([1, 2, 3].map(index => run.language!.generate({ request: request([user(`q${index}`)]), signal: signal() })
      .then(() => undefined), ));
    expect(results).toHaveLength(3);
    expect(methods('turn/start')).toHaveLength(3);
  });

  it('sends images as native input items and rejects media when the model is text only', async () => {
    const image = { type: 'image', data: { media: { kind: 'url', value: 'https://example.test/a.png' } } };
    const run = execution({}, { modelInput: ['text', 'image'] });
    await run.language!.generate({ request: request([user('look', [image])]), signal: signal() });
    expect(methods('turn/start')[0].params.input[1]).toEqual({ type: 'image', url: 'https://example.test/a.png' });
    const plain = execution({}, { sessionKey: 's2' });
    await expect(plain.language!.generate({ request: request([user('look', [image])]), signal: signal() })).rejects.toMatchObject({ code: 'unsupported-parameter' });
  });

  it('lists models from the CLI model/list without hidden entries', async () => {
    const parsed = codexAppServerProvider.serviceSchema.parse({ command: process.execPath, args: [stub] });
    const models = await provider.discover!({ service: { options: parsed } as any, credentials: undefined as any, fetch: globalThis.fetch, signal: signal() });
    expect(models).toEqual([{ id: 'gpt-fake', label: 'Fake' }]);
  });

  it('reports a clear error when the codex binary is missing', async () => {
    const run = execution({ command: join(dir, 'no-such-codex'), args: undefined });
    await expect(run.language!.generate({ request: request([user('hi')]), signal: signal() })).rejects.toMatchObject({ message: expect.stringContaining('Install the official Codex CLI') });
  });

  describe('dynamic tools (zhin agent loop executes them)', () => {
    const tool = (name: string) => ({ name, description: `${name} tool`, parameters: z.object({ tz: z.string().optional() }) }) as any;
    const toolRequest = (messages: any[], names = ['get_time']) => ({ context: { systemPrompt: 'You are zhin.', messages, tools: names.map(tool) } }) as any;
    const toolResult = (id: string, text: string, isError = false) => ({ role: 'toolResult', timestamp: 3, toolCallId: id, toolName: 'get_time', content: [{ type: 'text', text }], isError }) as any;
    const calls = (message: any) => message.content.filter((block: any) => block.type === 'toolCall');
    const withCalls = (message: any) => ({ ...message, role: 'assistant', timestamp: 2 });

    it('opts into the experimental API and advertises tools as dynamicTools on thread/start', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution();
      await run.language!.generate({ request: toolRequest([user('time?')], ['get_time', 'other_tool']), signal: signal() });
      expect(methods('initialize')[0].params.capabilities).toEqual({ experimentalApi: true });
      const tools = methods('thread/start')[0].params.dynamicTools;
      expect(tools.map((t: any) => t.name)).toEqual(['get_time', 'other_tool']);
      expect(tools[0]).toMatchObject({ type: 'function', description: 'get_time tool' });
      expect(tools[0].inputSchema.properties.tz).toBeDefined();
      expect(methods('thread/start')[0].params).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' });
    });

    it('returns the call to the agent loop, holds the turn, and resumes it with the tool result', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution();
      const first: any = await run.language!.generate({ request: toolRequest([user('time?')]), signal: signal() });
      expect(first.stopReason).toBe('toolCalls');
      expect(calls(first)).toEqual([{ type: 'toolCall', id: 'call-turn-1-0', name: 'get_time', arguments: { tz: 'UTC' } }]);
      expect(methods('turn/interrupt')).toHaveLength(0);
      const second: any = await run.language!.generate({ request: toolRequest([user('time?'), withCalls(first), toolResult('call-turn-1-0', '12:00')]), signal: signal() });
      expect(second.stopReason).toBe('stop');
      expect(second.content).toEqual([{ type: 'text', text: 'tool-said:12:00' }]);
      expect(methods('thread/start')).toHaveLength(1);
      expect(methods('turn/start')).toHaveLength(1);
      expect(received().find(m => m.id === 9000 && m.result)?.result).toEqual({ contentItems: [{ type: 'inputText', text: '12:00' }], success: true });
    });

    it('streams text and keeps the thread for the next user message after a tool round', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution();
      const first: any = await run.language!.generate({ request: toolRequest([user('a')]), signal: signal() });
      const history = [user('a'), withCalls(first), toolResult('call-turn-1-0', 'x')];
      const second: any = await run.language!.generate({ request: toolRequest(history), signal: signal() });
      const third: any = await run.language!.generate({ request: toolRequest([...history, second, user('b')]), signal: signal() });
      expect(third.stopReason).toBe('toolCalls');
      expect(methods('thread/start')).toHaveLength(1);
      expect(methods('turn/start')).toHaveLength(2);
    });

    it('returns tool errors and policy denials to the model as failed tool output', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution();
      const first: any = await run.language!.generate({ request: toolRequest([user('t')]), signal: signal() });
      const out: any = await run.language!.generate({
        request: toolRequest([user('t'), withCalls(first), toolResult('call-turn-1-0', 'Permission denied: owner role required', true)]), signal: signal(),
      });
      expect(out.content[0].text).toBe('tool-said:Permission denied: owner role required[ERR]');
      expect(received().find(m => m.id === 9000 && m.result)?.result.success).toBe(false);
    });

    it('batches several calls of one turn and refuses tools zhin never advertised', async () => {
      process.env.STUB_MODE = 'tools2';
      const run = execution();
      const first: any = await run.language!.generate({ request: toolRequest([user('t')], ['get_time', 'other_tool']), signal: signal() });
      expect(calls(first).map((call: any) => call.name)).toEqual(['get_time', 'other_tool']);
      const out: any = await run.language!.generate({
        request: toolRequest([user('t'), withCalls(first), toolResult('call-turn-1-0', 'a'), toolResult('call-turn-1-1', 'b')], ['get_time', 'other_tool']), signal: signal(),
      });
      expect(out.content[0].text).toBe('tool-said:a|b');
      const unknown = execution({}, { sessionKey: 's2' });
      const answer: any = await unknown.language!.generate({ request: toolRequest([user('t')]), signal: signal() });
      expect(answer.stopReason).toBe('toolCalls');
      expect(calls(answer)).toHaveLength(1); // the unadvertised second call was refused inside the provider
      const done: any = await unknown.language!.generate({ request: toolRequest([user('t'), withCalls(answer), toolResult('call-turn-1-0', 'a')]), signal: signal() });
      expect(done.content[0].text).toMatch(/^tool-said:a\|Unknown tool: other_tool\[ERR\]$|^tool-said:Unknown tool: other_tool\[ERR\]\|a$/u);
    });

    it('gives up on a held turn when zhin never returns the result', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution({ toolResultTimeoutMs: 1000 });
      const first: any = await run.language!.generate({ request: toolRequest([user('t')]), signal: signal() });
      await new Promise(resolve => setTimeout(resolve, 1400));
      expect(methods('turn/interrupt')).toHaveLength(1);
      expect(received().find(m => m.id === 9000 && m.result)?.result.success).toBe(false);
      const late: any = await run.language!.generate({ request: toolRequest([user('t'), withCalls(first), toolResult('call-turn-1-0', 'late')]), signal: signal() });
      expect(late.content[0].text).toBe('fresh-with-activity');
      expect(methods('thread/start')).toHaveLength(2);
    });

    it('cancels a held turn when the conversation moves on instead of answering the tool call', async () => {
      process.env.STUB_MODE = 'tool';
      const run = execution();
      const first: any = await run.language!.generate({ request: toolRequest([user('t')]), signal: signal() });
      const next: any = await run.language!.generate({ request: toolRequest([user('t'), withCalls(first), user('never mind')]), signal: signal() });
      expect(next.stopReason).toBe('toolCalls');
      expect(methods('turn/interrupt')).toHaveLength(1);
      expect(methods('thread/start')).toHaveLength(2);
    });

    it('keeps chat-only behaviour when tools are disabled or the call has no session key', async () => {
      process.env.STUB_MODE = 'ok';
      const off = execution({ tools: false });
      await off.language!.generate({ request: toolRequest([user('hi')]), signal: signal() });
      expect(methods('initialize')[0].params.capabilities).toBeUndefined();
      expect(methods('thread/start')[0].params.dynamicTools).toBeUndefined();
      const unkeyed = execution({}, { sessionKey: null });
      await unkeyed.language!.generate({ request: toolRequest([user('hi')]), signal: signal() });
      expect(methods('thread/start')[1].params.dynamicTools).toBeUndefined();
    });
  });
});
