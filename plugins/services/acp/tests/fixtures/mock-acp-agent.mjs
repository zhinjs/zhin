import { createInterface } from 'node:readline';

let sessionCounter = 0;
let nextServerReqId = 1;
const pendingServerReqs = new Map();
const activePrompts = new Map();

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendRequest(method, params) {
  const id = `srv-${nextServerReqId++}`;
  return new Promise((resolve, reject) => {
    pendingServerReqs.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (raw) => {
  const line = raw.trim();
  if (!line) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  // Response to server-initiated request (e.g. session/request_permission)
  if (msg.id !== undefined && !msg.method) {
    const pending = pendingServerReqs.get(msg.id);
    if (!pending) return;
    pendingServerReqs.delete(msg.id);
    if (msg.error) pending.reject(new Error(msg.error.message));
    else pending.resolve(msg.result);
    return;
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
        agentCapabilities: { loadSession: false },
      },
    });
    return;
  }

  if (msg.method === 'session/new') {
    const sessionId = `mock-sess-${++sessionCounter}`;
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { sessionId },
    });
    return;
  }

  if (msg.method === 'session/cancel') {
    const sessionId = msg.params?.sessionId;
    const active = activePrompts.get(sessionId);
    if (active) {
      active.cancel();
    }
    return;
  }

  if (msg.method === 'session/prompt') {
    const sessionId = msg.params?.sessionId;
    const text = msg.params?.prompt?.[0]?.text ?? '';

    if (text === 'check-env') {
      const reply = JSON.stringify({
        leakedSecret: process.env.ZHIN_HOST_SECRET ?? null,
        allowedVar: process.env.ACP_EXPLICIT_VAR ?? null,
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: reply },
          },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (text === 'need-permission') {
      const resp = await sendRequest('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId: 'tc-perm-1',
          title: 'Run pnpm test',
          kind: 'execute',
          rawInput: { command: 'pnpm test' },
        },
        options: [
          { optionId: 'allow-once', name: '允许一次', kind: 'allow_once' },
          { optionId: 'reject-once', name: '拒绝', kind: 'reject_once' },
        ],
      });
      const outcome = resp?.outcome;
      const summary = outcome?.outcome === 'selected'
        ? `approved:${outcome.optionId}`
        : 'denied:cancelled';
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: summary },
          },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    if (text === 'slow-turn') {
      let finished = false;
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        activePrompts.delete(sessionId);
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'slow-done' },
            },
          },
        });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      }, 5000);
      activePrompts.set(sessionId, {
        cancel() {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          activePrompts.delete(sessionId);
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'cancelled' } });
        },
      });
      return;
    }

    // Default: emit tool call, update, unknown forward-compatible event, and chunked text
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-1',
          title: 'Read package.json',
          kind: 'read',
          status: 'in_progress',
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-1',
          status: 'completed',
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'future_extension_event',
          payload: { ok: true },
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `echo(${sessionId}): ` },
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text },
        },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
