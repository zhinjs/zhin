// Fake `codex app-server` (JSONL JSON-RPC over stdio) used by codex-app-server.test.ts.
// Behaviour: STUB_MODE env (ok | noauth | approval | hang | quota | crash-once), log of every received message -> STUB_LOG.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const mode = process.env.STUB_MODE ?? 'ok';
const logFile = process.env.STUB_LOG;
const crashMarker = process.env.STUB_CRASH_MARKER;
let threads = 0; let turns = 0; let nextServerId = 9000;
const log = entry => { if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`); };
log({ argv: process.argv.slice(2) });
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const pendingReplies = new Map();
const active = new Map();

function finishTurn(threadId, turnId, status, error) {
  send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status, error: error ?? null } } });
}

function runToolTurn(threadId, turnId, text) {
  send({ method: 'turn/started', params: { threadId, turn: { id: turnId, items: [], status: 'inProgress' } } });
  if (text.includes('[tool activity')) { // resumed on a fresh thread: no tool call, just answer
    send({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'i1', delta: 'fresh-with-activity' } });
    return finishTurn(threadId, turnId, 'completed');
  }
  const count = mode === 'tools2' ? 2 : 1;
  const results = [];
  for (let i = 0; i < count; i += 1) {
    const id = nextServerId++;
    pendingReplies.set(id, reply => {
      results.push(reply.error ? `RPCERR:${reply.error.message}` : `${(reply.result?.contentItems ?? []).map(c => c.text ?? c.imageUrl).join('+')}${reply.result?.success === false ? '[ERR]' : ''}`);
      if (results.length < count) return;
      send({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'i1', delta: `tool-said:${results.join('|')}` } });
      finishTurn(threadId, turnId, 'completed');
    });
    send({ id, method: 'item/tool/call', params: { threadId, turnId, callId: `call-${turnId}-${i}`, tool: i === 0 ? 'get_time' : 'other_tool', arguments: { tz: 'UTC' }, namespace: null } });
  }
}

function runTurn(threadId, turnId, text) {
  if (mode === 'tool' || mode === 'tools2' || mode === 'toolhang') return runToolTurn(threadId, turnId, text);
  send({ method: 'turn/started', params: { threadId, turn: { id: turnId, items: [], status: 'inProgress' } } });
  if (mode === 'hang') { active.set(turnId, threadId); return; }
  if (mode === 'stall-mid') {
    active.set(turnId, threadId);
    send({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'i1', delta: 'partial' } });
    return;
  }
  if (mode === 'quota') {
    send({ method: 'error', params: { threadId, turnId, willRetry: false, error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' } } });
    return finishTurn(threadId, turnId, 'failed', { message: 'limit', codexErrorInfo: 'usageLimitExceeded' });
  }
  const go = () => {
    for (const piece of [`echo(${turns}):`, ' ', text.slice(-40)]) send({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'i1', delta: piece } });
    send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { total: {}, last: { inputTokens: 20, cachedInputTokens: 5, outputTokens: 7, reasoningOutputTokens: 2, totalTokens: 27 } } } });
    finishTurn(threadId, turnId, 'completed');
  };
  if (mode === 'approval') {
    const id = nextServerId++;
    pendingReplies.set(id, go);
    send({ id, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: 'c1', command: 'rm -rf /' } });
  } else go();
}

createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  log(message);
  if (message.method === undefined && message.id !== undefined) { // reply to our server request
    pendingReplies.get(message.id)?.(message); pendingReplies.delete(message.id); return;
  }
  const { id, method, params } = message;
  if (method === 'initialize') return send({ id, result: { userAgent: 'fake' } });
  if (method === 'initialized') return;
  if (method === 'account/read') return send({ id, result: mode === 'noauth' ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: null, planType: 'plus' }, requiresOpenaiAuth: true } });
  if (method === 'thread/start') return send({ id, result: { thread: { id: `thread-${++threads}` } } });
  if (method === 'thread/unsubscribe') return send({ id, result: {} });
  if (method === 'model/list') return send({ id, result: { data: [{ id: 'm1', model: 'gpt-fake', displayName: 'Fake', hidden: false }, { id: 'h', model: 'hidden', hidden: true }], nextCursor: null } });
  if (method === 'turn/start') {
    if (mode === 'crash-once' && crashMarker && !existsSync(crashMarker)) { writeFileSync(crashMarker, '1'); process.exit(3); }
    const turnId = `turn-${++turns}`;
    const text = params.input.filter(item => item.type === 'text').map(item => item.text).join('\n');
    if (mode === 'delay-start') {
      active.set(turnId, params.threadId);
      return setTimeout(() => send({ id, result: { turn: { id: turnId, items: [], status: 'inProgress' } } }), 120);
    }
    send({ id, result: { turn: { id: turnId, items: [], status: 'inProgress' } } });
    return setTimeout(() => runTurn(params.threadId, turnId, text), 5);
  }
  if (method === 'turn/interrupt') {
    send({ id, result: {} });
    const threadId = active.get(params.turnId); active.delete(params.turnId);
    if (threadId) finishTurn(threadId, params.turnId, 'interrupted');
    return;
  }
  send({ id, error: { code: -32601, message: `unknown ${method}` } });
});
