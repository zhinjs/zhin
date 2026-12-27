import { classifyProviderError, isProviderFailureMessage, modelFallbackFailure } from '../../src/index.js';
import { failureOutcome, languageOutcome, meteredUsage, ProviderBudgetError, type InferenceMeter, type InferenceMeterOutcome } from '../../src/provider/meter.js';
import { EMPTY_TOKEN_USAGE, type AssistantMessage } from '../../src/llm/types/agent-message.js';
import { ProviderAdmissionError } from '../../src/provider/types.js';
import { ProviderProtocolError } from '../../src/providers/errors.js';
import type { ProviderExecution } from '../../src/provider/driver.js';
import { anthropicProvider } from '../../src/providers/api-key.js';
import { callContext, driverFixture, prompt } from '../providers/fixtures.js';
import { assistant, context, runtimeFixture } from './fixtures.js';

const request = { context: { systemPrompt: 'system', messages: [] } };
function used(input: number, output: number): AssistantMessage {
  return { ...assistant(), usage: { ...structuredClone(EMPTY_TOKEN_USAGE), reported: { input: true, output: true }, input, output, totalTokens: input + output } };
}
function recorder(refuse = false) {
  const outcomes: InferenceMeterOutcome[] = [], kinds: string[] = [];
  const meter: InferenceMeter = { begin: async call => {
    kinds.push(call.request.kind);
    if (refuse) throw new ProviderBudgetError('total-cost');
    return { settle: async outcome => { outcomes.push(outcome); } };
  } };
  return { meter, outcomes, kinds };
}
async function open(execution: ProviderExecution, meter: InferenceMeter) {
  const { runtime, calls } = runtimeFixture({ execution, meter });
  return { client: await runtime.openOperation({ context }), calls };
}
const language = (value: Partial<NonNullable<ProviderExecution['language']>>): ProviderExecution =>
  ({ language: { generate: async () => assistant(), stream: async () => (async function* () {})(), ...value } });

describe('inference meter', () => {
  it('meters language, decision and image requests with what they reported', async () => {
    const { meter, outcomes, kinds } = recorder();
    const { client } = await open({ language: { generate: async () => used(10, 5), stream: async () => (async function* () { yield { type: 'done' as const, message: used(20, 6) }; })() },
      decision: { evaluate: async () => ({ model: 'decision', answers: {}, usage: { inputTokens: 7, outputTokens: 1 } }) as never },
      image: { generate: async () => ({ mimeType: 'image/png', base64: '', model: 'image' }) } }, meter);
    await client.generate({ request });
    for await (const _ of await client.stream({ request })) { /* drain */ }
    const [decision] = await client.list({ kind: 'decision' });
    await client.evaluate({ profile: decision!.reference, state: {}, questions: {} });
    await client.generateImage({ request: { prompt: 'cat' } });
    expect(kinds).toEqual(['language', 'language', 'decision', 'image']);
    expect(outcomes.map(outcome => outcome.kind === 'answered' ? outcome.usage?.input ?? outcome.images : outcome.kind)).toEqual([10, 20, 7, 1]);
    await client.close();
  });

  it('refuses before the service is called', async () => {
    const { meter } = recorder(true);
    let sent = 0;
    const { client, calls } = await open(language({ generate: async () => { sent++; return assistant(); }, stream: async () => { sent++; return (async function* () {})(); } }), meter);
    await expect(client.generate({ request })).rejects.toBeInstanceOf(ProviderBudgetError);
    await expect(client.stream({ request })).rejects.toBeInstanceOf(ProviderBudgetError);
    expect(sent).toBe(0);
    await client.close();
    expect(calls.released).toBe(2);
  });

  it('settles a stream before its close resolves and charges a cut-off stream for its output', async () => {
    const { meter, outcomes } = recorder();
    const { client } = await open(language({ stream: async () => (async function* () {
      yield { type: 'text_delta' as const, text: 'half' };
      yield { type: 'text_delta' as const, text: ' more' };
    })() }), meter);
    const run = await client.stream({ request });
    for await (const _ of run) break;
    expect(outcomes).toEqual([{ kind: 'answered', text: 'half' }]);
    await client.close();
  });

  it('charges nothing for refused requests and the input for cancelled ones', async () => {
    const { meter, outcomes } = recorder();
    const controller = new AbortController();
    const { client } = await open(language({
      generate: async ({ signal }) => {
        if (!outcomes.length) throw Object.assign(new Error('no'), { statusCode: 500 });
        controller.abort();
        signal.throwIfAborted();
        return assistant();
      },
      stream: async () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw Object.assign(new Error('no'), { statusCode: 429 }); } }) }),
    }), meter);
    await expect(client.generate({ request })).rejects.toThrow('no');
    await expect(client.generate({ request, signal: controller.signal })).rejects.toThrow();
    await expect((async () => { for await (const _ of await client.stream({ request })) { /* drain */ } })()).rejects.toThrow('no');
    expect(outcomes.map(outcome => outcome.kind)).toEqual(['rejected', 'interrupted', 'rejected']);
    await client.close();
  });

  it('charges a failure unless the service provably did no work', () => {
    const { signal } = new AbortController();
    const kind = (error: unknown) => failureOutcome(error, signal).kind;
    expect(kind(Object.assign(new Error('no'), { statusCode: 429 }))).toBe('rejected');
    expect(kind(new ProviderAdmissionError('no'))).toBe('rejected');
    expect(kind(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))).toBe('rejected');
    expect(kind(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))).toBe('interrupted');
    expect(kind(new ProviderProtocolError('unsupported-parameter'))).toBe('rejected');
    const addresses = (...codes: string[]) => new TypeError('fetch failed', { cause: new AggregateError(codes.map(code => ({ code }))) });
    expect(kind(addresses('ENETUNREACH', 'ECONNREFUSED'))).toBe('rejected');
    expect(kind(addresses('ENETUNREACH', 'ECONNRESET'))).toBe('interrupted');
    expect(languageOutcome({ ...assistant(), content: [], stopReason: 'error', errorMessage: 'finish' }).kind).toBe('interrupted');
    expect(kind(new ProviderProtocolError('invalid-response'))).toBe('interrupted');
    expect(kind(new Error('Missing structured output'))).toBe('interrupted');
    // The service answered with its own error code (MiniMax, Cloudflare images).
    expect(kind(new ProviderProtocolError('invalid-response', undefined, true))).toBe('rejected');
    const broken = (code: string, syscall: string) => new TypeError('terminated', { cause: { code, syscall } });
    expect(kind(broken('EHOSTUNREACH', 'connect'))).toBe('rejected');
    expect(kind(broken('EPROTO', 'write'))).toBe('rejected');
    expect(kind(broken('EHOSTUNREACH', 'read'))).toBe('interrupted');
    expect(kind(broken('ENETUNREACH', 'write'))).toBe('interrupted');
  });

  it('charges a request that closing the operation cuts off', async () => {
    const { meter, outcomes } = recorder();
    let started!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    const { client } = await open(language({ generate: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      started();
    }) }), meter);
    const answer = client.generate({ request });
    void answer.catch(() => undefined);
    await running;
    await client.close();
    await expect(answer).rejects.toThrow();
    expect(outcomes).toEqual([{ kind: 'interrupted' }]);
  });

  it('charges when an earlier attempt inside the driver was sent, whatever the last one says', async () => {
    for (const [first, expected] of [['ECONNRESET', 'interrupted'], ['ECONNREFUSED', 'rejected']] as const) {
      const codes: string[] = [first, 'ECONNREFUSED', first, 'ECONNREFUSED'], failures: unknown[] = [];
      const fetch = (async () => { throw new TypeError('fetch failed', { cause: { code: codes.shift() } }); }) as typeof globalThis.fetch;
      const f = driverFixture({ definition: anthropicProvider, options: { baseUrl: 'https://api.anthropic.com/v1' },
        model: { id: 'm', protocol: 'anthropic-messages', kinds: ['language'], streaming: true }, parameters: { maxRetries: 1 }, fetch });
      const client = await f.runtime.openOperation({ context: callContext });
      await client.generate({ request: { context: prompt } }).catch(error => failures.push(error));
      await (async () => { for await (const _ of await client.stream({ request: { context: prompt } })) { /* drain */ } })().catch(error => failures.push(error));
      await client.close();
      expect(codes).toEqual([]);
      expect(failures.map(error => failureOutcome(error, new AbortController().signal).kind)).toEqual([expected, expected]);
    }
  });

  it('keeps that charge when the retried stream fails after its headers', async () => {
    let calls = 0;
    const fetch = (async () => {
      if (!calls++) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      return new Response('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof globalThis.fetch;
    const f = driverFixture({ definition: anthropicProvider, options: { baseUrl: 'https://api.anthropic.com/v1' },
      model: { id: 'm', protocol: 'anthropic-messages', kinds: ['language'], streaming: true }, parameters: { maxRetries: 1 }, fetch });
    const client = await f.runtime.openOperation({ context: callContext });
    const failure = await (async () => { for await (const _ of await client.stream({ request: { context: prompt } })) { /* drain */ } })().catch(error => error);
    await client.close();
    expect(calls).toBe(2);
    expect(failureOutcome(failure, new AbortController().signal).kind).toBe('interrupted');
  });

  it('counts cached tokens inside the input for every service', () => {
    const base = structuredClone(EMPTY_TOKEN_USAGE);
    expect(meteredUsage({ ...base, input: 100, output: 10, cacheRead: 60, totalTokens: 110 })).toMatchObject({ input: 100, cacheRead: 60 });
    // Codex app-server: input 40 beside 60 cached.
    expect(meteredUsage({ ...base, input: 40, output: 10, cacheRead: 60, totalTokens: 110 })).toMatchObject({ input: 100, cacheRead: 60 });
    expect(meteredUsage(base)).toBeUndefined();
  });

  it('is final: no retry, no other model, a message users may see', () => {
    const error = new ProviderBudgetError('customer-cost', 'a');
    expect(classifyProviderError(error)).toEqual({ kind: 'budget_exhausted', retryable: false });
    expect(modelFallbackFailure(error)).toBeUndefined();
    expect(isProviderFailureMessage(error.message)).toBe(true);
  });
});
