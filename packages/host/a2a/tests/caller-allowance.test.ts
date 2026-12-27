import type { RequestContext } from '@a2a-js/sdk/server';
import type { TurnOutcome, TurnRequest } from '@zhin.js/agent/turn';
import { ALL, NONE, only, type BudgetAmounts, type Mail } from '@zhin.js/harness';
import { ZhinA2AExecutor } from '../src/agent-executor.js';
import { installRuntimeA2aMailbox } from '../src/mailbox-remote-transport.js';
import { parseInboundPropagation, resolveInboundToolScope } from '../src/propagation.js';

const usage = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 };
const completed: TurnOutcome = { status: 'completed', output: [{ type: 'text', content: 'done' }], usage };
const budget: BudgetAmounts = { modelCalls: 4, tokens: 32_000, wallMs: 30_000, sideEffects: 2 };

describe('receiving Agent runs a remote Mail within its grant', () => {
  const mail = (tools: unknown): Mail => ({
    id: 'mail-1', kind: 'ask', engagementId: 'eng-1', from: { kind: 'actor', actor: 'zhin' }, to: 'coder',
    authority: {
      principal: { kind: 'human', id: 'alice', trust: 'trusted' }, trust: 'trusted', tools: tools as Mail['authority']['tools'],
      contacts: NONE, egress: { network: false, hosts: NONE }, approvers: ['alice'], chain: ['zhin'],
    },
    grantId: 'g-1', body: { kind: 'ask', question: 'ping' }, createdAt: 1,
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  /** Installs a receiver whose own transport sends back into its route. */
  function install(outcome: TurnOutcome = completed) {
    const requests: TurnRequest[] = [];
    let route!: (request: Request, context: object) => Promise<Response>;
    // The transport keeps the `fetch` it finds when it is built.
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => route(new Request(url, init), {}));
    const { transport } = installRuntimeA2aMailbox({
      http: { route: (_method: string, _path: string, handler: typeof route) => { route = handler; return () => undefined; } } as never,
      config: { secret: 'mesh-secret', peers: [{ actor: 'coder', url: 'http://peer.test/a2a/mailbox' }] },
      agentHost: { protocol: { listBindings: () => [], execute: async (_name: string, request: TurnRequest) => { requests.push(request); return outcome; } } } as never,
    });
    return { requests, send: (message: Mail, granted = budget) => transport.send(message, granted) };
  }

  it('hands the tools and the budget of the Mail to the Agent runtime', async () => {
    const { requests, send } = install({ ...completed, allowanceUse: { modelCalls: 3, tokens: 900, sideEffects: 1 } });
    expect(await send(mail(only(['read_file'])))).toEqual({ status: 'completed', content: 'done', consumed: { modelCalls: 3, tokens: 900, sideEffects: 1 } });
    expect(requests[0]!.policy.allowance).toEqual({ tools: only(['read_file']), budget: { modelCalls: 4, tokens: 32_000, sideEffects: 2 } });
  });

  it('reports a turn stopped by its budget as rejected, with what it used', async () => {
    const { send } = install({ status: 'budget_exceeded', budget: 'tokens', usage, allowanceUse: { modelCalls: 2, tokens: 31_000, sideEffects: 0 } });
    expect(await send(mail(ALL))).toEqual({ status: 'rejected', content: 'Agent budget exceeded: tokens', consumed: { modelCalls: 2, tokens: 31_000, sideEffects: 0 } });
  });

  it.each(['modelCalls', 'tokens', 'wallMs'] as const)('does not start a turn when no %s is left', async key => {
    const { requests, send } = install();
    expect(await send(mail(ALL), { ...budget, [key]: 0 })).toMatchObject({ status: 'rejected', consumed: { modelCalls: 0, tokens: 0 } });
    expect(requests).toHaveLength(0);
  });

  it('grants no tool for a scope it cannot read', async () => {
    for (const scope of [undefined, null, 'all', ['read_file'], {}, { kind: 'every' }, { kind: 'only' }, { kind: 'only', names: 'read_file' }]) {
      expect(resolveInboundToolScope(scope)).toEqual(NONE);
    }
    expect(resolveInboundToolScope({ kind: 'only', names: ['read_file', 1] })).toEqual(only(['read_file']));
    expect(resolveInboundToolScope({ kind: 'all' })).toEqual(ALL);
    const { requests, send } = install();
    await send(mail(undefined));
    expect(requests[0]!.policy.allowance?.tools).toEqual(NONE);
  });
});

describe('receiving Agent runs an A2A task within the limits its caller propagates', () => {
  async function requestOf(zhin?: Record<string, unknown>): Promise<TurnRequest> {
    let received!: TurnRequest;
    const executor = new ZhinA2AExecutor({ agentName: 'coder', protocol: {
      listBindings: () => [{ name: 'coder' } as never],
      execute: async (_name, request) => { received = request; return completed; },
    } });
    await executor.execute({ taskId: 't', contextId: 'c', userMessage: { messageId: 'm', parts: [], ...(zhin ? { metadata: { zhin } } : {}) } } as unknown as RequestContext,
      { publish: () => undefined, finished: () => undefined } as never);
    return received;
  }

  it('leaves an ordinary A2A client, which propagates nothing, unrestricted', async () => {
    expect((await requestOf()).policy.allowance).toBeUndefined();
    expect((await requestOf({ callStack: ['a:b'] })).policy.allowance).toBeUndefined();
  });

  it('applies the propagated tool ceiling and remaining budget', async () => {
    expect((await requestOf({ authorityCeiling: { tools: only(['grep']) }, remainingBudget: { modelCalls: 2, tokens: 'lots' } })).policy.allowance)
      .toEqual({ tools: only(['grep']), budget: { modelCalls: 2 } });
    expect((await requestOf({ authorityCeiling: {} })).policy.allowance).toEqual({ tools: NONE });
  });

  it('ends the turn when the remaining wall time is over', async () => {
    const { signal } = await requestOf({ remainingBudget: { wallMs: 5 } });
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('aborts immediately when remaining wallMs is zero', async () => {
    const { signal } = await requestOf({ remainingBudget: { wallMs: 0 } });
    expect(signal.aborted).toBe(true);
  });

  it('intersects the tools of the header and the message', () => {
    const headers = new Headers({ 'X-Zhin-Authority-Ceiling': JSON.stringify({ tools: ALL }) });
    const parsed = parseInboundPropagation(headers, { message: { metadata: { zhin: { authorityCeiling: { tools: only(['grep']) } } } } });
    expect(parsed.authorityCeiling?.tools).toEqual(only(['grep']));
  });
});
