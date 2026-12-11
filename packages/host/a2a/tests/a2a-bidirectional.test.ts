import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskState, type Task } from '@a2a-js/sdk';
import { ServerCallContext, UnauthenticatedUser, type A2ARequestHandler } from '@a2a-js/sdk/server';
import {
  ALL,
  InMemoryBudgetLedger,
  InMemoryEngagementJournal,
  NONE,
  attenuate,
  createGuardKernel,
  createHarness,
  createMailbox,
  isAttenuationOf,
  only,
  rootAuthority,
  type Authority,
  type BudgetAmounts,
  type Principal,
} from '@zhin.js/harness';
import { createHttpHost } from '@zhin.js/host-http/node';
import type { AgentHostPort } from '@zhin.js/agent/runtime';
import {
  A2A_CALL_LOOP_ERROR_CODE,
  A2aCallLoopError,
  A2aHttpTransport,
  A2aRpcError,
  PeerDirectory,
  PersistentA2aTaskStore,
  ZHIN_A2A_HEADER_AUTHORITY_CEILING,
  ZHIN_A2A_HEADER_CALL_STACK,
  ZHIN_A2A_HEADER_REMAINING_BUDGET,
  ZhinA2AExecutor,
  createInMemoryTaskPersistenceAdapter,
  createKvTaskPersistenceAdapter,
  handleJsonRpc,
  handleRest,
  installRuntimeA2a,
  type A2aKvStoreLike,
} from '../src/index.js';
import { buildAgentCardForBinding } from '../src/card-builder.js';

const hosts: Array<ReturnType<typeof createHttpHost>> = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

function sampleAuthority(): Authority {
  return {
    principal: { kind: 'human', id: 'alice', trust: 'trusted', venue: { kind: 'private', id: 'alice' } },
    trust: 'trusted',
    tools: only(['search', 'read_file', 'shell_exec']),
    contacts: only(['coder', 'planner']),
    egress: { network: true, hosts: only(['api.example.com', 'internal.example.com']) },
    approvers: ['alice'],
    chain: ['zhin'],
  };
}

function jsonResponseMock(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sseResponseMock(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('PeerDirectory discovery, caching, and location-transparent lookup', () => {
  it('fetches and caches /.well-known/agent.json, resolves endpoints, and looks up local vs remote agents', async () => {
    let now = 1_000;
    const fetchedUrls: string[] = [];
    const fetchedHeaders: Array<Record<string, string>> = [];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchedUrls.push(url);
      fetchedHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return jsonResponseMock({
        name: 'Remote Coder',
        description: 'Remote coding agent',
        version: '1.0.0',
        supportedInterfaces: [
          { url: 'https://coder.example.com/a2a/coder/jsonrpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
        ],
        skills: [{ id: 'code-audit', name: 'Code Audit', tags: ['security', 'typescript'] }],
      });
    }) as unknown as typeof fetch;

    const dir = new PeerDirectory({
      fetchImpl,
      now: () => now,
      defaultCardCacheTtlMs: 10_000,
      localBindings: () => [
        { name: 'zhin', providerAlias: 'openai', model: 'gpt', mcpServers: [] },
      ],
      peers: [
        {
          id: 'coder',
          url: 'https://coder.example.com/a2a/coder',
          auth: { type: 'bearer', token: 'coder-token' },
          authorityCeiling: {
            tools: only(['search', 'read_file']),
            maxTrust: 'group_member',
            egress: { network: true, hosts: only(['api.example.com']) },
          },
          budgetCeiling: { modelCalls: 4, tokens: 8_000 },
        },
        {
          id: 'unrestricted-default',
          url: 'https://readonly.example.com',
        },
      ],
    });

    // Location-transparent lookup resolves local binding first, then remote peer (including #instance suffix).
    expect(dir.resolveLocation('zhin')).toMatchObject({ kind: 'local', agentName: 'zhin' });
    expect(dir.resolveLocation('coder#ephemeral-9')).toMatchObject({
      kind: 'remote',
      peerId: 'coder',
      endpointUrl: 'https://coder.example.com/a2a/coder',
    });
    expect(dir.resolveLocation('missing')).toBeUndefined();

    // First discovery fetches /.well-known/agent.json with bearer auth.
    const card = await dir.discoverAgentCard('coder');
    expect(card).toMatchObject({ name: 'Remote Coder' });
    expect(fetchedUrls).toEqual(['https://coder.example.com/a2a/coder/.well-known/agent.json']);
    expect(fetchedHeaders[0]?.authorization).toBe('Bearer coder-token');

    // Second discovery within TTL uses cache (no fetch).
    now += 5_000;
    await dir.discoverAgentCard('coder');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Endpoint resolution now uses discovered AgentCard JSONRPC URL, and skill lookup finds the peer.
    expect(dir.resolveEndpointUrl('coder')).toBe('https://coder.example.com/a2a/coder/jsonrpc');
    expect(dir.findBySkill('typescript').map((p) => p.id)).toEqual(['coder']);

    // Past TTL refreshes from remote.
    now += 6_000;
    await dir.discoverAgentCard('coder');
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // Peer without authorityCeiling never defaults to ALL.
    const defaultCeiling = dir.ceilingOf('unrestricted-default');
    expect(defaultCeiling).toBeDefined();
    expect(defaultCeiling?.tools).toEqual(NONE);
    expect(defaultCeiling?.contacts).toEqual(NONE);
    expect(defaultCeiling?.maxTrust).toBe('stranger');
    expect(defaultCeiling?.egress).toEqual({ network: false, hosts: NONE });
  });

  it('falls back to /.well-known/agent-card.json if /.well-known/agent.json returns 404', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/.well-known/agent.json')) {
        return new Response('Not Found', { status: 404 });
      }
      return jsonResponseMock({ name: 'Fallback Card', url: 'https://peer.test/jsonrpc' });
    }) as unknown as typeof fetch;

    const dir = new PeerDirectory({
      fetchImpl,
      peers: [{ id: 'planner', url: 'https://peer.test' }],
    });

    const card = await dir.discoverAgentCard('planner');
    expect(card).toMatchObject({ name: 'Fallback Card' });
    expect(urls).toEqual([
      'https://peer.test/.well-known/agent.json',
      'https://peer.test/.well-known/agent-card.json',
    ]);
    expect(dir.resolveEndpointUrl('planner')).toBe('https://peer.test/jsonrpc');
  });
});

describe('A2aHttpTransport standard JSON-RPC 2.0 client & callStack loop guard', () => {
  it('implements message/send, message/stream (SSE), tasks/get, tasks/cancel with propagation headers', async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: Record<string, any> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>;
      requests.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body,
      });

      if (body.method === 'message/send') {
        return jsonResponseMock({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            kind: 'task',
            id: 'task-100',
            contextId: 'ctx-1',
            status: {
              state: 'input-required',
              message: {
                kind: 'message',
                messageId: 'm-ask',
                role: 'agent',
                parts: [{ kind: 'text', text: 'Please confirm target environment' }],
                metadata: { choices: ['staging', 'prod'] },
              },
            },
            metadata: { inputRequired: { prompt: 'Please confirm target environment', step: 'approval' } },
          },
        });
      }

      if (body.method === 'message/stream') {
        return sseResponseMock([
          `data: ${JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { kind: 'task', id: 'task-101', contextId: 'ctx-1', status: { state: 'working' } },
          })}\n\n`,
          // Split across chunks mid-frame to test SSE buffering.
          `data: ${JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              kind: 'status-update',
              taskId: 'task-101',
              contextId: 'ctx-1',
              status: {
                state: 'working',
                message: { kind: 'message', messageId: 'm-p1', role: 'agent', parts: [{ kind: 'text', text: 'Analyzing...' }] },
              },
              final: false,
            },
          })}`,
          `\n\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              kind: 'artifact-update',
              taskId: 'task-101',
              contextId: 'ctx-1',
              artifact: { artifactId: 'a-1', parts: [{ kind: 'text', text: 'partial chunk' }] },
              append: true,
              lastChunk: false,
            },
          })}\n\n`,
          `data: ${JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              kind: 'status-update',
              taskId: 'task-101',
              contextId: 'ctx-1',
              status: {
                state: 'completed',
                message: { kind: 'message', messageId: 'm-done', role: 'agent', parts: [{ kind: 'text', text: 'Finished!' }] },
              },
              final: true,
            },
          })}\n\n`,
        ]);
      }

      if (body.method === 'tasks/get') {
        return jsonResponseMock({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            kind: 'task',
            id: body.params.id,
            contextId: 'ctx-1',
            status: {
              state: 'completed',
              message: { kind: 'message', messageId: 'm-get', role: 'agent', parts: [{ kind: 'text', text: 'Task output' }] },
            },
          },
        });
      }

      if (body.method === 'tasks/cancel') {
        return jsonResponseMock({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            kind: 'task',
            id: body.params.id,
            contextId: 'ctx-1',
            status: { state: 'canceled' },
          },
        });
      }

      return jsonResponseMock({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
    }) as unknown as typeof fetch;

    const dir = new PeerDirectory({
      peers: [
        {
          id: 'worker',
          url: 'https://worker.example.com/a2a/worker/jsonrpc',
          auth: 'worker-secret',
          authorityCeiling: {
            tools: only(['read_file', 'git_diff']),
            contacts: only(['helper']),
            maxTrust: 'group_member',
            egress: { network: true, hosts: only(['api.example.com']) },
          },
          budgetCeiling: { modelCalls: 3, tokens: 4_000, wallMs: 15_000, sideEffects: 1 },
        },
      ],
    });

    const transport = new A2aHttpTransport({
      directory: dir,
      instanceId: 'inst-alpha',
      fetchImpl,
    });

    // 1. message/send with input-required surfacing and attenuated authority/budget propagation
    const sendRes = await transport.sendMessage({
      peerId: 'worker',
      text: 'audit repo',
      contextId: 'ctx-1',
      callStack: ['inst-root:planner'],
      authority: sampleAuthority(),
      remainingBudget: { modelCalls: 10, tokens: 2_500, wallMs: 60_000, sideEffects: 5 },
    });

    expect(sendRes.state).toBe('input-required');
    expect(sendRes.taskId).toBe('task-100');
    expect(sendRes.inputRequired).toEqual({
      taskId: 'task-100',
      contextId: 'ctx-1',
      prompt: 'Please confirm target environment',
      metadata: {
        choices: ['staging', 'prod'],
        inputRequired: { prompt: 'Please confirm target environment', step: 'approval' },
      },
    });

    const firstReq = requests[0]!;
    expect(firstReq.headers.authorization).toBe('Bearer worker-secret');
    expect(firstReq.headers[ZHIN_A2A_HEADER_CALL_STACK]).toBe('inst-root:planner,inst-alpha:worker');
    expect(JSON.parse(firstReq.headers[ZHIN_A2A_HEADER_AUTHORITY_CEILING]!)).toMatchObject({
      trust: 'group_member',
      // Intersection of ['search', 'read_file', 'shell_exec'] and ['read_file', 'git_diff']
      tools: { kind: 'only', names: ['read_file'] },
      // Intersection of ['coder', 'planner'] and ['helper']
      contacts: { kind: 'only', names: [] },
      egress: { network: true, hosts: { kind: 'only', names: ['api.example.com'] } },
    });
    expect(JSON.parse(firstReq.headers[ZHIN_A2A_HEADER_REMAINING_BUDGET]!)).toEqual({
      modelCalls: 3,
      tokens: 2_500,
      wallMs: 15_000,
      sideEffects: 1,
    });
    expect(firstReq.body.params.message.metadata.zhin.callStack).toEqual([
      'inst-root:planner',
      'inst-alpha:worker',
    ]);

    // 2. message/stream SSE
    const events = [];
    for await (const ev of transport.streamMessage({ peerId: 'worker', text: 'stream it' })) {
      events.push(ev);
    }
    expect(events.map((e) => e.kind)).toEqual(['task', 'status-update', 'artifact-update', 'status-update']);
    expect(events[1]).toMatchObject({ kind: 'status-update', state: 'working', text: 'Analyzing...' });
    expect(events[2]).toMatchObject({ kind: 'artifact-update', text: 'partial chunk', append: true, lastChunk: false });
    expect(events[3]).toMatchObject({ kind: 'status-update', state: 'completed', text: 'Finished!', final: true });

    // 3. tasks/get
    const taskSnap = await transport.getTask({ peerId: 'worker', taskId: 'task-101', historyLength: 5 });
    expect(taskSnap).toMatchObject({ taskId: 'task-101', state: 'completed', text: 'Task output' });

    // 4. tasks/cancel
    const cancelSnap = await transport.cancelTask({ peerId: 'worker', taskId: 'task-101' });
    expect(cancelSnap).toMatchObject({ taskId: 'task-101', state: 'canceled' });
  });

  it('enforces outbound callStack loop guard before dispatching any HTTP call', async () => {
    const fetchImpl = vi.fn(async () => jsonResponseMock({})) as unknown as typeof fetch;
    const dir = new PeerDirectory({
      peers: [{ id: 'worker', url: 'https://worker.example.com/jsonrpc' }],
    });
    const transport = new A2aHttpTransport({
      directory: dir,
      instanceId: 'inst-b',
      fetchImpl,
    });

    await expect(
      transport.sendMessage({
        peerId: 'worker',
        text: 'looped',
        callStack: ['inst-a:worker', 'inst-b:reviewer'],
      }),
    ).rejects.toThrow(A2aCallLoopError);

    await expect(async () => {
      for await (const _ev of transport.streamMessage({
        peerId: 'worker',
        text: 'looped stream',
        callStack: ['inst-a:worker'],
      })) {
        // unreachable
      }
    }).rejects.toThrow(A2aCallLoopError);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('enforces inbound X-Zhin-Call-Stack loop detection in handleJsonRpc and handleRest', async () => {
    const card = buildAgentCardForBinding(
      { name: 'zhin', providerAlias: 'openai', model: 'gpt', mcpServers: [] } as never,
      'http://localhost',
    );
    const getAgentCard = vi.fn(async () => card);
    const sendMessage = vi.fn();
    const handler = { getAgentCard, sendMessage } as unknown as A2ARequestHandler;

    // 1. Instance cycle: header contains inst-a:peer-b hitting inst-a
    const rpcReq = new Request('http://localhost/a2a/zhin/jsonrpc', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [ZHIN_A2A_HEADER_CALL_STACK]: 'inst-a:peer-b,inst-b:peer-a',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'req-42',
        method: 'message/send',
        params: {
          message: { kind: 'message', messageId: 'm1', role: 'user', parts: [{ kind: 'text', text: 'hi' }] },
        },
      }),
    });
    const rpcRes = await handleJsonRpc(rpcReq, handler, undefined, { instanceId: 'inst-a' });
    expect(rpcRes.status).toBe(200);
    const rpcJson = await rpcRes.json() as { id: string; error: { code: number; message: string; data: { reason: string } } };
    expect(rpcJson.id).toBe('req-42');
    expect(rpcJson.error.code).toBe(A2A_CALL_LOOP_ERROR_CODE);
    expect(rpcJson.error.data.reason).toBe('CALL_STACK_LOOP');
    expect(sendMessage).not.toHaveBeenCalled();

    // 2. Duplicate peer hop cycle even without instanceId
    const restReq = new Request('http://localhost/a2a/zhin/rest/message:send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'a2a-version': '1.0',
        [ZHIN_A2A_HEADER_CALL_STACK]: 'inst-1:coder,inst-2:coder',
      },
      body: JSON.stringify({
        message: { messageId: 'm2', role: 'ROLE_USER', parts: [{ text: 'hi' }] },
      }),
    });
    const restRes = await handleRest(restReq, handler, 'message:send');
    expect(restRes.status).toBe(409);
    expect(await restRes.json()).toMatchObject({ code: 'CALL_STACK_LOOP' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('integrates with @zhin.js/harness RemoteMailTransport using PeerDirectory ceilingOf (never ALL)', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { id: string };
      return jsonResponseMock({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          kind: 'task',
          id: 'task-harness',
          status: {
            state: 'completed',
            message: { kind: 'message', messageId: 'm-ok', role: 'agent', parts: [{ kind: 'text', text: 'remote ok' }] },
          },
        },
      });
    }) as unknown as typeof fetch;

    const dir = new PeerDirectory({
      peers: [
        {
          id: 'remote-analyst',
          url: 'https://analyst.example.com/jsonrpc',
          authorityCeiling: {
            tools: only(['analyze']),
            maxTrust: 'group_member',
            egress: { network: false, hosts: NONE },
          },
          budgetCeiling: { modelCalls: 2, tokens: 1500 },
        },
      ],
    });
    const transport = new A2aHttpTransport({ directory: dir, instanceId: 'inst-main', fetchImpl });

    let capturedMailAuthority: Authority | undefined;
    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => (agent === 'zhin'
        ? { agent: 'zhin', tools: ALL, contacts: ALL, maxTrust: 'master', egress: { network: true, hosts: ALL }, acceptsFrom: ALL }
        : undefined),
      rootAuthority,
      attenuate,
      remoteTransport: {
        canRoute: (target) => transport.canRoute(target),
        ceilingOf: (target) => transport.ceilingOf(target),
        send: (mail, budget) => {
          capturedMailAuthority = mail.authority;
          return transport.send(mail, budget);
        },
      },
      runTurn: async (_actor, batch) => {
        const res = await harness.send('zhin', batch[0]!, {
          kind: 'ask',
          to: 'remote-analyst',
          text: 'analyze data',
        });
        expect(res).toMatchObject({ ok: true, result: { status: 'completed', content: 'remote ok' } });
        return { status: 'completed', content: 'done' };
      },
    });

    const master: Principal = { kind: 'human', id: 'owner', trust: 'master', venue: { kind: 'private', id: 'owner' } };
    const budget: BudgetAmounts = { modelCalls: 10, tokens: 10_000, wallMs: 30_000, sideEffects: 2 };
    await harness.open({ principal: master, entry: 'zhin', body: { kind: 'human', text: 'go', venue: master.venue! }, budget });
    await harness.idle();

    expect(capturedMailAuthority?.tools).toEqual(only(['analyze']));
    expect(capturedMailAuthority?.trust).toBe('group_member');
    expect(capturedMailAuthority?.egress).toEqual({ network: false, hosts: NONE });
  });
});

describe('PersistentA2aTaskStore restart hydration and bidirectional HTTP A2A', () => {
  it('hydrates persisted tasks across simulated restarts and enforces TTL with KV adapter', async () => {
    let now = 10_000;
    const rawKv = new Map<string, string>();
    const kv: A2aKvStoreLike = {
      get: (key) => rawKv.get(key),
      set: (key, value) => { rawKv.set(key, value); },
      delete: (key) => { rawKv.delete(key); },
      entries: (prefix = '') => [...rawKv.entries()].filter(([k]) => k.startsWith(prefix)),
    };

    const ctx = new ServerCallContext({ user: new UnauthenticatedUser() });
    const adapter1 = createKvTaskPersistenceAdapter(kv);
    const store1 = new PersistentA2aTaskStore({
      adapter: adapter1,
      terminalTtlMs: 5_000,
      now: () => now,
    });

    const workingTask: Task = {
      id: 't-input',
      contextId: 'ctx-a',
      status: { state: TaskState.TASK_STATE_INPUT_REQUIRED, timestamp: '2026-01-01T00:00:10.000Z', message: undefined },
      artifacts: [],
      history: [],
      metadata: { prompt: 'Need API key' },
    };
    const doneTask: Task = {
      id: 't-done',
      contextId: 'ctx-a',
      status: { state: TaskState.TASK_STATE_COMPLETED, timestamp: '2026-01-01T00:00:09.000Z', message: undefined },
      artifacts: [],
      history: [],
      metadata: {},
    };

    await store1.save(doneTask, ctx);
    now = 12_000;
    await store1.save(workingTask, ctx);

    // Simulate process restart at now = 15_000: doneTask (saved at 10_000, ttl 5_000) has expired; workingTask survives.
    now = 15_000;
    const adapter2 = createKvTaskPersistenceAdapter(kv);
    const store2 = new PersistentA2aTaskStore({
      adapter: adapter2,
      terminalTtlMs: 5_000,
      now: () => now,
    });

    expect(await store2.load('t-done', ctx)).toBeUndefined();
    const hydrated = await store2.load('t-input', ctx);
    expect(hydrated?.id).toBe('t-input');
    expect(hydrated?.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED);
    expect((await store2.list({} as never, ctx)).tasks.map((t) => t.id)).toEqual(['t-input']);
    // Expired doneTask was cleaned up from backing KV store too.
    expect([...rawKv.keys()]).toHaveLength(1);
  });

  it('supports end-to-end input-required pause, restart hydration, resume, SSE progress, and cross-instance loop guard', async () => {
    const backing = createInMemoryTaskPersistenceAdapter();
    let turnCount = 0;

    const createAgentHost = (instanceTag: string): AgentHostPort => ({
      protocol: {
        listBindings: () => [{ name: 'planner', providerAlias: 'openai', model: 'gpt', mcpServers: [] }],
        execute: async (_name, request) => {
          turnCount += 1;
          await request.ports.activity?.publish({ type: 'progress', data: { message: `${instanceTag}:step-1` } });
          await request.ports.activity?.publish({ type: 'chunk', data: { text: 'drafting...' } });

          if (request.input.text.includes('ambiguous') && turnCount === 1) {
            await request.ports.activity?.publish({
              type: 'input_required',
              data: { prompt: 'Which region should I deploy to?', options: ['us-east', 'eu-west'] },
            });
            return {
              status: 'completed' as const,
              output: [],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            };
          }

          return {
            status: 'completed' as const,
            output: [{ type: 'text' as const, content: `Resolved: ${request.input.text}` }],
            usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
          };
        },
      },
      introspection: { listMcpServers: () => [] },
      console: {} as never,
    });

    // Boot server #1 with PersistentA2aTaskStore
    const http1 = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http1);
    const stop1 = installRuntimeA2a({
      http: http1,
      agentHost: createAgentHost('srv1'),
      config: { token: 'mesh-token', instanceId: 'inst-remote' },
      fallbackPublicUrl: 'http://127.0.0.1',
      taskPersistenceAdapter: backing,
    });
    const { port: port1 } = await http1.listen();

    const dir = new PeerDirectory({
      peers: [
        {
          id: 'remote-planner',
          url: `http://127.0.0.1:${port1}/a2a/planner`,
          auth: { type: 'bearer', token: 'mesh-token' },
          authorityCeiling: { tools: only(['deploy']), maxTrust: 'group_member' },
        },
      ],
    });
    await dir.discoverAgentCard('remote-planner');
    expect(dir.resolveEndpointUrl('remote-planner')).toBe(`http://127.0.0.1/a2a/planner/jsonrpc`);

    // Override rpcUrl for actual local ephemeral port connection after verifying card discovery
    dir.register({
      id: 'remote-planner',
      url: `http://127.0.0.1:${port1}/a2a/planner/jsonrpc`,
      auth: { type: 'bearer', token: 'mesh-token' },
      authorityCeiling: { tools: only(['deploy']), maxTrust: 'group_member' },
    });

    const client = new A2aHttpTransport({ directory: dir, instanceId: 'inst-caller' });

    // 1. First message triggers input-required
    const paused = await client.sendMessage({
      peerId: 'remote-planner',
      text: 'ambiguous deploy request',
      contextId: 'ctx-deploy',
    });
    expect(paused.state).toBe('input-required');
    expect(paused.inputRequired?.prompt).toBe('Which region should I deploy to?');
    expect(paused.inputRequired?.metadata).toMatchObject({ options: ['us-east', 'eu-west'] });

    // 2. Simulate server restart with a new HTTP server & fresh PersistentA2aTaskStore sharing `backing`
    stop1();
    await http1.close();

    const http2 = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http2);
    installRuntimeA2a({
      http: http2,
      agentHost: createAgentHost('srv2'),
      config: { token: 'mesh-token', instanceId: 'inst-remote' },
      fallbackPublicUrl: 'http://127.0.0.1',
      taskPersistenceAdapter: backing,
    });
    const { port: port2 } = await http2.listen();

    dir.register({
      id: 'remote-planner',
      url: `http://127.0.0.1:${port2}/a2a/planner/jsonrpc`,
      auth: { type: 'bearer', token: 'mesh-token' },
      authorityCeiling: { tools: only(['deploy']), maxTrust: 'group_member' },
    });

    // 3. Hydrated task is readable via tasks/get after restart
    const afterRestart = await client.getTask({ peerId: 'remote-planner', taskId: paused.taskId });
    expect(afterRestart.state).toBe('input-required');
    expect(afterRestart.taskId).toBe(paused.taskId);

    // 4. Resume the same taskId -> completes cleanly
    const resumed = await client.sendMessage({
      peerId: 'remote-planner',
      taskId: paused.taskId,
      contextId: paused.contextId,
      text: 'eu-west',
    });
    expect(resumed.state).toBe('completed');
    expect(resumed.text).toBe('Resolved: eu-west');

    // 5. SSE streaming emits live progress + artifact chunks + completion
    const streamEvents = [];
    for await (const ev of client.streamMessage({ peerId: 'remote-planner', text: 'stream check' })) {
      streamEvents.push(ev);
    }
    expect(streamEvents.some((e) => e.kind === 'status-update' && e.state === 'working' && e.text === 'srv2:step-1')).toBe(true);
    expect(streamEvents.some((e) => e.kind === 'artifact-update' && e.text === 'drafting...' && e.append === true)).toBe(true);
    expect(streamEvents.some((e) => e.kind === 'status-update' && e.state === 'completed' && e.text === 'Resolved: stream check')).toBe(true);

    // 6. Cross-instance inbound loop guard rejects cyclic call back to inst-remote
    const cyclicClient = new A2aHttpTransport({ directory: dir, instanceId: 'inst-caller-2' });
    await expect(
      cyclicClient.sendMessage({
        peerId: 'remote-planner',
        text: 'callback loop',
        callStack: ['inst-remote:other-peer'],
      }),
    ).rejects.toMatchObject({
      name: 'A2aRpcError',
      code: A2A_CALL_LOOP_ERROR_CODE,
    });
  });
});
