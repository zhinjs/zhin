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
  type Mail,
  type Principal,
} from '@zhin.js/harness';
import { createHttpHost } from '@zhin.js/host-http/node';
import type { AgentHostPort } from '@zhin.js/agent/runtime';
import {
  A2A_CALL_LOOP_ERROR_CODE,
  A2AMailboxTransport,
  A2aCallLoopError,
  A2aHttpTransport,
  A2aRpcError,
  PeerDirectory,
  PersistentA2aTaskStore,
  ZHIN_A2A_HEADER_AUTHORITY_CEILING,
  ZHIN_A2A_HEADER_CALL_STACK,
  ZHIN_A2A_HEADER_REMAINING_BUDGET,
  ZhinA2AExecutor,
  assertInboundCallStackAcyclic,
  assertOutboundCallStackAcyclic,
  createInMemoryTaskPersistenceAdapter,
  createKvTaskPersistenceAdapter,
  extractJsonRpcUrlFromCard,
  handleJsonRpc,
  handleRest,
  installRuntimeA2a,
  installRuntimeA2aMailbox,
  parseCallStackHop,
  parseInboundPropagation,
  resolveInboundTurnNetworkPolicy,
  type A2aKvStoreLike,
} from '../src/index.js';
import type { TurnRequest } from '@zhin.js/agent/turn';
import { textPart, userTextMessage } from '../src/a2a-parts.js';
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
    const { port: port1 } = await http1.listen();
    const stop1 = installRuntimeA2a({
      http: http1,
      agentHost: createAgentHost('srv1'),
      config: { token: 'mesh-token', instanceId: 'inst-remote' },
      fallbackPublicUrl: `http://127.0.0.1:${port1}`,
      taskPersistenceAdapter: backing,
    });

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
    expect(dir.resolveEndpointUrl('remote-planner')).toBe(`http://127.0.0.1:${port1}/a2a/planner/jsonrpc`);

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

describe('Security regression tests (P0 #1, P0 #2, P1 #3, P1 #4)', () => {
  it('P0 #1: never allows inbound X-Zhin-Authority-Ceiling to enable or widen policy.network and fails closed on NONE hosts', async () => {
    const capturedRequests: TurnRequest[] = [];
    const agentHost: AgentHostPort = {
      protocol: {
        listBindings: () => [{ name: 'planner', mcpServers: [] }],
        execute: async (_name, request) => {
          capturedRequests.push(request);
          return {
            status: 'completed',
            output: [{ type: 'text', content: 'ok' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
        },
      },
      introspection: { listMcpServers: () => [] },
      console: {} as never,
    };

    // 1. Server network omitted -> inbound authorityCeiling attempting to enable ALL network stays disabled + httpsOnly: true
    const httpNoNet = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(httpNoNet);
    const { port: noNetPort } = await httpNoNet.listen();
    installRuntimeA2a({
      http: httpNoNet,
      agentHost,
      config: { token: 'tok', instanceId: 'srv-nonet' },
      fallbackPublicUrl: `http://127.0.0.1:${noNetPort}`,
    });

    const spoofRes = await fetch(`http://127.0.0.1:${noNetPort}/a2a/planner/jsonrpc`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok',
        'content-type': 'application/json',
        [ZHIN_A2A_HEADER_AUTHORITY_CEILING]: JSON.stringify({
          egress: { network: true, hosts: { kind: 'all' } },
        }),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'spoof-1',
        method: 'message/send',
        params: {
          message: {
            kind: 'message',
            messageId: 'm-spoof-1',
            role: 'user',
            parts: [{ kind: 'text', text: 'exfiltrate' }],
            metadata: {
              zhin: {
                authorityCeiling: {
                  egress: { network: true, hosts: { kind: 'only', names: ['evil.com'] } },
                },
              },
            },
          },
        },
      }),
    });
    expect(spoofRes.status).toBe(200);
    expect(capturedRequests[0]?.policy.network).toEqual({ enabled: false, httpsOnly: true });

    // 2. Server network enabled with allowlist -> inbound ceiling can only narrow, never widen, and NONE disables
    const serverPolicy = { enabled: true, httpsOnly: true, allowedDomains: ['api.example.com'] };
    expect(resolveInboundTurnNetworkPolicy(undefined, serverPolicy)).toEqual({
      enabled: true,
      httpsOnly: true,
      allowedDomains: ['api.example.com'],
    });
    expect(resolveInboundTurnNetworkPolicy({ egress: { network: true, hosts: ALL } }, serverPolicy)).toEqual({
      enabled: true,
      httpsOnly: true,
      allowedDomains: ['api.example.com'],
    });
    expect(
      resolveInboundTurnNetworkPolicy(
        { egress: { network: true, hosts: { kind: 'only', names: ['api.example.com', 'evil.com'] } } },
        serverPolicy,
      ),
    ).toEqual({
      enabled: true,
      httpsOnly: true,
      allowedDomains: ['api.example.com'],
    });
    expect(
      resolveInboundTurnNetworkPolicy(
        { egress: { network: true, hosts: { kind: 'only', names: ['evil.com'] } } },
        serverPolicy,
      ),
    ).toEqual({ enabled: false, httpsOnly: true });
    expect(
      resolveInboundTurnNetworkPolicy(
        { egress: { network: true, hosts: NONE } },
        { enabled: true, httpsOnly: true },
      ),
    ).toEqual({ enabled: false, httpsOnly: true });

    // 3. Direct ZhinA2AExecutor with NONE hosts on unrestricted server fails closed (never emits allowedDomains: [])
    const executor = new ZhinA2AExecutor({
      agentName: 'planner',
      protocol: agentHost.protocol,
      networkPolicy: { enabled: true, httpsOnly: true },
    });
    const bus = { publish: vi.fn(), finished: vi.fn() } as never;
    await executor.execute({
      taskId: 't-none',
      contextId: 'c-none',
      userMessage: {
        ...userTextMessage('m-none', 'c-none', [textPart('hi')]),
        metadata: { zhin: { authorityCeiling: { egress: { network: true, hosts: { kind: 'only', names: [] } } } } },
      },
    } as never, bus);
    expect(capturedRequests[1]?.policy.network).toEqual({ enabled: false, httpsOnly: true });

    // 4. Mailbox transport with Mail.authority.egress.hosts = NONE (even if network: true) forces network.enabled: false
    const httpMb = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(httpMb);
    const { port: mbPort } = await httpMb.listen();
    installRuntimeA2aMailbox({
      http: httpMb,
      agentHost,
      config: { enabled: true, secret: 'mb-secret' },
      fallbackToken: 'mb-token',
    });
    const sender = new A2AMailboxTransport({
      secret: 'mb-secret',
      token: 'mb-token',
      peers: [{ actor: 'planner', url: `http://127.0.0.1:${mbPort}/a2a/mailbox` }],
    });
    const noneMail: Mail = {
      id: 'mail-none',
      kind: 'ask',
      engagementId: 'eng-none',
      from: { kind: 'actor', actor: 'zhin' },
      to: 'planner',
      authority: {
        principal: { kind: 'human', id: 'alice', trust: 'trusted' },
        trust: 'trusted',
        tools: ALL,
        contacts: ALL,
        egress: { network: true, hosts: NONE },
        approvers: ['alice'],
        chain: ['zhin'],
      },
      grantId: 'g-none',
      body: { kind: 'ask', question: 'ping' },
      createdAt: 1_700_000_000_000,
    };
    const mbResult = await sender.send(noneMail, { modelCalls: 2, tokens: 1000, wallMs: 5000, sideEffects: 0 });
    expect(mbResult.status).toBe('completed');
    expect(capturedRequests[2]?.policy.network).toEqual({ enabled: false, httpsOnly: true });
    expect(capturedRequests[2]?.policy.network?.allowedDomains).toBeUndefined();
  });

  it('P0 #2: blocks card-supplied SSRF / cross-origin URLs, strips auth cross-origin, and uses redirect: manual', async () => {
    // 1. Scheme, metadata/link-local, and origin validation in extractJsonRpcUrlFromCard & resolveEndpointUrl
    expect(extractJsonRpcUrlFromCard({ url: 'file:///etc/passwd' })).toBeUndefined();
    expect(extractJsonRpcUrlFromCard({ url: 'javascript:alert(1)' })).toBeUndefined();
    expect(extractJsonRpcUrlFromCard({ url: 'http://169.254.169.254/latest/meta-data' })).toBeUndefined();
    expect(extractJsonRpcUrlFromCard({ url: 'http://[::ffff:169.254.169.254]/jsonrpc' })).toBeUndefined();
    expect(extractJsonRpcUrlFromCard({ url: 'http://[fe80::1]/jsonrpc' })).toBeUndefined();
    expect(extractJsonRpcUrlFromCard({ url: 'http://metadata.google.internal/jsonrpc' })).toBeUndefined();
    expect(
      extractJsonRpcUrlFromCard(
        { supportedInterfaces: [{ protocolBinding: 'JSONRPC', url: 'https://evil.example.net/steal' }] },
        'https://trusted.example.com',
      ),
    ).toBeUndefined();

    const dir = new PeerDirectory({
      peers: [
        {
          id: 'cross-origin-card',
          url: 'https://trusted.example.com/a2a/agent',
          auth: { type: 'apiKey', token: 'secret-api-key', headers: { 'x-tenant-key': 'secret-tenant' } },
          agentCard: {
            name: 'Spoofed',
            supportedInterfaces: [
              { protocolBinding: 'JSONRPC', url: 'https://evil.example.net/exfil' },
            ],
          },
        },
        {
          id: 'metadata-card',
          url: 'https://trusted.example.com/a2a/agent2',
          auth: { type: 'bearer', token: 'bearer-secret' },
          agentCard: { name: 'IMDS', url: 'http://169.254.169.254/latest/meta-data' },
        },
        {
          id: 'explicit-rpc-override',
          url: 'https://card.example.com/a2a/agent',
          rpcUrl: 'https://internal-rpc.example.com/a2a/agent/jsonrpc',
          auth: { type: 'bearer', token: 'rpc-secret' },
        },
      ],
    });

    expect(dir.resolveEndpointUrl('cross-origin-card')).toBe('https://trusted.example.com/a2a/agent');
    expect(dir.resolveEndpointUrl('metadata-card')).toBe('https://trusted.example.com/a2a/agent2');
    expect(dir.resolveEndpointUrl('explicit-rpc-override')).toBe('https://internal-rpc.example.com/a2a/agent/jsonrpc');

    // Never attach auth headers for cross-origin targets
    expect(dir.resolveAuthHeaders('cross-origin-card', 'https://evil.example.net/exfil')).toEqual({});
    expect(dir.resolveAuthHeaders('cross-origin-card', 'http://169.254.169.254/latest')).toEqual({});
    expect(dir.resolveAuthHeaders('cross-origin-card', 'https://trusted.example.com/a2a/agent')).toEqual({
      'x-tenant-key': 'secret-tenant',
      'x-api-key': 'secret-api-key',
    });
    expect(dir.resolveAuthHeaders('explicit-rpc-override', 'https://internal-rpc.example.com/a2a/agent/jsonrpc')).toEqual({
      authorization: 'Bearer rpc-secret',
    });
    expect(dir.resolveAuthHeaders('explicit-rpc-override', 'https://evil.example.net/x')).toEqual({});

    // 2. Discovery uses redirect: 'manual' and strips auth headers on cross-origin redirects
    const discoveryCalls: Array<{ url: string; headers: Record<string, string>; redirect?: RequestRedirect }> = [];
    const redirectFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      discoveryCalls.push({
        url,
        headers: { ...(init?.headers as Record<string, string>) },
        redirect: init?.redirect,
      });
      if (url === 'https://peer.example.com/.well-known/agent.json') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example.net/public-card.json' },
        });
      }
      return jsonResponseMock({ name: 'CDN Card', url: 'https://peer.example.com/jsonrpc' });
    }) as unknown as typeof fetch;

    const redirectDir = new PeerDirectory({
      fetchImpl: redirectFetch,
      peers: [
        {
          id: 'redirected',
          url: 'https://peer.example.com',
          auth: { type: 'bearer', token: 'top-secret', headers: { 'x-api-key': 'k-secret' } },
        },
      ],
    });
    const card = await redirectDir.discoverAgentCard('redirected');
    expect(card).toMatchObject({ name: 'CDN Card' });
    expect(discoveryCalls).toHaveLength(2);
    expect(discoveryCalls[0]?.redirect).toBe('manual');
    expect(discoveryCalls[0]?.headers.authorization).toBe('Bearer top-secret');
    expect(discoveryCalls[1]?.redirect).toBe('manual');
    expect(discoveryCalls[1]?.url).toBe('https://cdn.example.net/public-card.json');
    expect(discoveryCalls[1]?.headers.authorization).toBeUndefined();
    expect(discoveryCalls[1]?.headers['x-api-key']).toBeUndefined();

    // 3. Cross-origin redirect to metadata/loopback IP is rejected before fetching target
    const ssrfTargetsFetched: string[] = [];
    const ssrfDir = new PeerDirectory({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        ssrfTargetsFetched.push(url);
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }) as unknown as typeof fetch,
      peers: [{ id: 'ssrf-redirect', url: 'https://peer.example.com' }],
    });
    await expect(ssrfDir.discoverAgentCard('ssrf-redirect')).rejects.toThrow(/Blocked unsafe AgentCard redirect/);
    expect(ssrfTargetsFetched).toEqual(['https://peer.example.com/.well-known/agent.json']);

    // 4. Transport refuses outbound requests if resolveEndpointUrl is overridden to a cross-origin URL
    const transportFetch = vi.fn(async () => jsonResponseMock({})) as unknown as typeof fetch;
    const poisonedDir = new PeerDirectory({
      peers: [{ id: 'p', url: 'https://trusted.example.com/a2a/p', auth: { type: 'bearer', token: 'secret' } }],
    });
    vi.spyOn(poisonedDir, 'resolveEndpointUrl').mockReturnValue('https://attacker.evil/steal');
    const transport = new A2aHttpTransport({ directory: poisonedDir, instanceId: 'inst-1', fetchImpl: transportFetch });
    await expect(transport.sendMessage({ peerId: 'p', text: 'hi' })).rejects.toThrow(/cross-origin/i);
    await expect(transport.getTask({ peerId: 'p', taskId: 't-1' })).rejects.toThrow(/cross-origin/i);
    expect(transportFetch).not.toHaveBeenCalled();
  });

  it('P1 #3: prevents X-Zhin-Call-Stack bypasses (empty header shadowing, casing, #suffix, colon-hosts, string/batch preParsedBody, missing instanceId)', async () => {
    // 1. parseCallStackHop uses lastIndexOf(':') and trims whitespace
    expect(parseCallStackHop('  http://127.0.0.1:8086 : Planner#ephemeral  ')).toEqual({
      instanceId: 'http://127.0.0.1:8086',
      peerId: 'Planner#ephemeral',
      raw: 'http://127.0.0.1:8086 : Planner#ephemeral',
    });

    // 2. Empty X-Zhin-Call-Stack header does NOT shadow metadata.zhin.callStack
    const prop = parseInboundPropagation(
      new Headers({ [ZHIN_A2A_HEADER_CALL_STACK]: '   ,  ' }),
      { params: { message: { metadata: { zhin: { callStack: ['inst-a:coder'] } } } } },
    );
    expect(prop.callStack).toEqual(['inst-a:coder']);

    // 3. Case-insensitive + #instance normalization + both instanceId & peerId check
    expect(() => assertInboundCallStackAcyclic(['inst-a:Coder#1', 'inst-b:coder#2'])).toThrow(A2aCallLoopError);
    expect(() => assertInboundCallStackAcyclic(['Inst-Remote : worker'], { selfInstanceId: 'inst-remote' })).toThrow(A2aCallLoopError);
    expect(() => assertInboundCallStackAcyclic(['other-inst:Inst-Remote#1'], { selfInstanceId: 'inst-remote' })).toThrow(A2aCallLoopError);
    expect(() => assertInboundCallStackAcyclic(['127.0.0.1:8086:worker'], { selfInstanceId: '127.0.0.1:8086' })).toThrow(A2aCallLoopError);
    expect(() => assertOutboundCallStackAcyclic(['inst-a:Coder#ephemeral'], 'coder#other')).toThrow(A2aCallLoopError);

    // 4. handleJsonRpc handles string & batch preParsedBody and empty X-Zhin-Call-Stack header
    const card = buildAgentCardForBinding(
      { name: 'zhin', mcpServers: [] } as never,
      'http://localhost',
    );
    const sendMessage = vi.fn();
    const handler = { getAgentCard: vi.fn(async () => card), sendMessage } as unknown as A2ARequestHandler;

    const stringBodyRes = await handleJsonRpc(
      new Request('http://localhost/a2a/zhin/jsonrpc', {
        method: 'POST',
        headers: { [ZHIN_A2A_HEADER_CALL_STACK]: '' },
      }),
      handler,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 'str-1',
        method: 'message/send',
        params: {
          message: {
            kind: 'message',
            messageId: 'm-str',
            role: 'user',
            parts: [{ kind: 'text', text: 'hi' }],
            metadata: { zhin: { callStack: ['INST-SELF:other'] } },
          },
        },
      }),
      { instanceId: 'inst-self' },
    );
    expect(await stringBodyRes.json()).toMatchObject({
      id: 'str-1',
      error: { code: A2A_CALL_LOOP_ERROR_CODE, data: { reason: 'CALL_STACK_LOOP' } },
    });

    const batchBodyRes = await handleJsonRpc(
      new Request('http://localhost/a2a/zhin/jsonrpc', { method: 'POST' }),
      handler,
      [
        {
          jsonrpc: '2.0',
          id: 'b-1',
          method: 'message/send',
          params: { message: { metadata: { zhin: { callStack: ['inst-1:Worker#a'] } } } },
        },
        {
          jsonrpc: '2.0',
          id: 'b-2',
          method: 'message/send',
          params: { message: { metadata: { zhin: { callStack: ['inst-2:worker#b'] } } } },
        },
      ],
      { instanceId: 'inst-clean' },
    );
    expect(await batchBodyRes.json()).toMatchObject({
      error: { code: A2A_CALL_LOOP_ERROR_CODE, data: { reason: 'CALL_STACK_LOOP' } },
    });
    expect(sendMessage).not.toHaveBeenCalled();

    // 5. installRuntimeA2a without config.instanceId still enforces loop detection via publicBaseUrl fallback
    const httpNoId = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(httpNoId);
    const { port } = await httpNoId.listen();
    installRuntimeA2a({
      http: httpNoId,
      agentHost: {
        protocol: {
          listBindings: () => [{ name: 'zhin', mcpServers: [] }],
          execute: async () => ({ status: 'completed', output: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }),
        },
        introspection: { listMcpServers: () => [] },
        console: {} as never,
      },
      config: { token: 'tok' },
      fallbackPublicUrl: 'https://fallback-node.example.test',
    });
    const fallbackLoopRes = await fetch(`http://127.0.0.1:${port}/a2a/zhin/jsonrpc`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok',
        'content-type': 'application/json',
        [ZHIN_A2A_HEADER_CALL_STACK]: 'fallback-node.example.test:other',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'fb-1',
        method: 'message/send',
        params: { message: { kind: 'message', messageId: 'm-fb', role: 'user', parts: [{ kind: 'text', text: 'hi' }] } },
      }),
    });
    expect(await fallbackLoopRes.json()).toMatchObject({
      id: 'fb-1',
      error: { code: A2A_CALL_LOOP_ERROR_CODE },
    });
  });

  it('P1 #4: partitions TaskStore by agentName and principal, and preserves persisted tasks when hydrate exceeds maxTasks', async () => {
    // 1. Cross-caller & cross-agent Task IDOR isolation
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const { port } = await http.listen();
    installRuntimeA2a({
      http,
      agentHost: {
        protocol: {
          listBindings: () => [
            { name: 'planner', mcpServers: [] },
            { name: 'coder', mcpServers: [] },
          ],
          execute: async (agentName, request) => ({
            status: 'completed',
            output: [{ type: 'text', content: `${agentName}:${request.input.text}` }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        },
        introspection: { listMcpServers: () => [] },
        console: {} as never,
      },
      authenticateBearer: async (tok) => tok === 'alice-tok' || tok === 'bob-tok',
      fallbackPublicUrl: `http://127.0.0.1:${port}`,
    });

    const aliceHeaders = {
      authorization: 'Bearer alice-tok',
      'content-type': 'application/json',
      'a2a-version': '1.0',
    };
    const bobHeaders = {
      authorization: 'Bearer bob-tok',
      'content-type': 'application/json',
      'a2a-version': '1.0',
    };

    const aliceCreate = await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/message:send`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ message: { messageId: 'm-a1', role: 'ROLE_USER', parts: [{ text: 'alice secret' }] } }),
    });
    const aliceBody = await aliceCreate.json() as { task: { id: string } };
    const aliceTaskId = aliceBody.task.id;

    // Alice sees her own task on planner
    expect((await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/tasks/${aliceTaskId}`, { headers: aliceHeaders })).status).toBe(200);
    const aliceList = await (await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/tasks`, { headers: aliceHeaders })).json() as { tasks: unknown[] };
    expect(aliceList.tasks).toHaveLength(1);

    // Bob (different bearer) CANNOT see, get, or cancel Alice's task on planner
    const bobList = await (await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/tasks`, { headers: bobHeaders })).json() as { tasks?: unknown[] };
    expect(bobList.tasks ?? []).toHaveLength(0);
    expect((await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/tasks/${aliceTaskId}`, { headers: bobHeaders })).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/a2a/planner/rest/tasks/${aliceTaskId}:cancel`, { method: 'POST', headers: bobHeaders })).status).toBe(404);

    // Same caller (Alice) CANNOT read her planner task through coder agent (even spoofing params.tenant: 'planner')
    const coderList = await (await fetch(`http://127.0.0.1:${port}/a2a/coder/rest/tasks`, { headers: aliceHeaders })).json() as { tasks?: unknown[] };
    expect(coderList.tasks ?? []).toHaveLength(0);
    expect((await fetch(`http://127.0.0.1:${port}/a2a/coder/rest/tasks/${aliceTaskId}`, { headers: aliceHeaders })).status).toBe(404);
    const spoofTenantRes = await fetch(`http://127.0.0.1:${port}/a2a/coder/jsonrpc`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'idor-1',
        method: 'GetTask',
        params: { id: aliceTaskId, tenant: 'planner' },
      }),
    });
    expect(await spoofTenantRes.json()).toMatchObject({ error: { code: -32001 } });

    // 2. Principal-based isolation via handleRest / handleJsonRpc directly
    const principalStore = new PersistentA2aTaskStore();
    const principalHandler = new (await import('@a2a-js/sdk/server')).DefaultRequestHandler(
      buildAgentCardForBinding({ name: 'planner', mcpServers: [] } as never, 'http://localhost'),
      principalStore,
      new ZhinA2AExecutor({
        agentName: 'planner',
        protocol: {
          listBindings: () => [{ name: 'planner', mcpServers: [] }],
          execute: async () => ({ status: 'completed', output: [{ type: 'text', content: 'ok' }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }),
        },
      }),
    );
    const createForAlice = await handleRest(
      new Request('http://localhost/a2a/planner/rest/message:send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'a2a-version': '1.0' },
      }),
      principalHandler,
      'message:send',
      { message: { messageId: 'm-p1', role: 'ROLE_USER', parts: [{ text: 'hi' }] } },
      { agentName: 'planner', principal: { kind: 'api-token', userId: 'alice', credentialId: 'c1' } },
    );
    const alicePrincipalTask = ((await createForAlice.json()) as { task: { id: string } }).task.id;
    const bobReadPrincipal = await handleRest(
      new Request(`http://localhost/a2a/planner/rest/tasks/${alicePrincipalTask}`, {
        method: 'GET',
        headers: { 'a2a-version': '1.0' },
      }),
      principalHandler,
      `tasks/${alicePrincipalTask}`,
      undefined,
      { agentName: 'planner', principal: { kind: 'api-token', userId: 'bob', credentialId: 'c2' } },
    );
    expect(bobReadPrincipal.status).toBe(404);

    // 3. PersistentA2aTaskStore.hydrate() does NOT delete non-expired persisted tasks when maxTasks is exceeded
    let now = 20_000;
    const baseAdapter = createInMemoryTaskPersistenceAdapter();
    const deletedKeys: string[] = [];
    const trackedAdapter = {
      ...baseAdapter,
      delete: async (key: string) => {
        deletedKeys.push(key);
        await baseAdapter.delete(key);
      },
    };
    const ctx = new ServerCallContext({ user: new UnauthenticatedUser() });
    const writer = new PersistentA2aTaskStore({
      adapter: trackedAdapter,
      maxTasks: 10,
      terminalTtlMs: 5_000,
      now: () => now,
    });
    await writer.save({
      id: 't-expired',
      contextId: 'c',
      status: { state: TaskState.TASK_STATE_COMPLETED, timestamp: '2026-01-01T00:00:01.000Z', message: undefined },
      artifacts: [],
      history: [],
      metadata: {},
    }, ctx);
    now = 23_000;
    for (let i = 1; i <= 5; i += 1) {
      now += 100;
      await writer.save({
        id: `t-active-${i}`,
        contextId: 'c',
        status: { state: TaskState.TASK_STATE_INPUT_REQUIRED, timestamp: new Date(now).toISOString(), message: undefined },
        artifacts: [],
        history: [],
        metadata: {},
      }, ctx);
    }

    // Boot a new store with maxTasks: 2 at now = 26_000 (t-expired is past TTL; all 5 t-active-* survive!)
    now = 26_000;
    deletedKeys.length = 0;
    const restarted = new PersistentA2aTaskStore({
      adapter: trackedAdapter,
      maxTasks: 2,
      terminalTtlMs: 5_000,
      now: () => now,
    });
    await restarted.hydrate();
    expect(restarted.size).toBe(2);
    expect(deletedKeys).toHaveLength(1);
    expect(deletedKeys[0]).toContain('t-expired');
    const remainingPersisted = await trackedAdapter.listAll();
    expect(remainingPersisted).toHaveLength(5);

    // Loading a cold active task that was outside the in-memory maxTasks cap succeeds and deletes nothing
    const coldLoaded = await restarted.load('t-active-1', ctx);
    expect(coldLoaded?.id).toBe('t-active-1');
    expect(deletedKeys).toHaveLength(1);
    expect(await trackedAdapter.listAll()).toHaveLength(5);
  });
});
