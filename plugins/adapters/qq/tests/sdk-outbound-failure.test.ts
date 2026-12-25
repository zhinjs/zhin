import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { qqDeliveryFailure } from '../src/delivery-error.js';
import { resolveOutboundMessageId } from '../src/protocol.js';
import { deliveryOutcome, refusedOrigin } from '../../test-utils/connection-failure.js';
import { QqActiveMessageGate, QqPassiveReplyLedger } from '../src/passive-reply.js';
import { sendQqMessages } from '../src/qq-send.js';

it.each(['reject', 'cut', 'missing-id'])('actual SDK outbound %s submits once and cannot claim delivery', async mode => {
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    request.resume();
    request.on('end', () => {
      if (mode === 'cut') { response.destroy(); return; }
      response.writeHead(mode === 'reject' ? 403 : 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(mode === 'reject' ? { code: 40001, message: 'private fixture' } : {}));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const require = createRequire(import.meta.url);
  const { Client } = require(join(dirname(require.resolve('qq-official-bot/package.json')), 'lib/client.js'));
  const address = server.address() as { port: number };
  const client = new Client({ mode: 'websocket', appid: 'fixture', secret: 'fixture', apiBaseUrl: `http://127.0.0.1:${address.port}`, timeout: 1000 });
  try {
    let error: unknown;
    try { const response = await client.request.post('/v2/users/fixture/messages', { content: 'fixture' }); resolveOutboundMessageId(response.data); }
    catch (failure) { error = failure; }
    expect(qqDeliveryFailure(error).failure).toMatchObject({ disposition: mode === 'reject' ? 'rejected' : 'unknown' });
    expect(requests).toBe(1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

it('actual SDK sends the msg_seq the Endpoint assigns to a passive reply', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      bodies.push(JSON.parse(raw || '{}'));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: `out-${bodies.length}` }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const require = createRequire(import.meta.url);
  const { Bot } = require(join(dirname(require.resolve('qq-official-bot/package.json')), 'lib/bot.js'));
  const address = server.address() as { port: number };
  const bot = new Bot({ mode: 'websocket', appid: 'fixture', secret: 'fixture', apiBaseUrl: `http://127.0.0.1:${address.port}`, timeout: 1000 });
  try {
    await bot.messageService.sendGroupMessage('g1', 'hi', { id: 'in-1' }, { msgSeq: 3 });
    await bot.messageService.sendGroupMessage('g1', 'hi again', { id: 'in-1' });
    expect(bodies[0]).toMatchObject({ msg_id: 'in-1', msg_seq: 3 });
    expect(bodies[1]).toMatchObject({ msg_id: 'in-1', msg_seq: expect.any(Number) });
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

it.each([['refused', { code: 'endpoint_disconnected', disposition: 'not_sent' }, 0], ['dropped', { disposition: 'unknown' }, 1]] as const)(
  'actual SDK reports a %s connection by what is known about the send', async (mode, outcome, submitted) => {
    let requests = 0;
    const server = createServer((request) => { requests++; request.socket.destroy(); });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = mode === 'refused' ? await refusedOrigin() : `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const require = createRequire(import.meta.url);
    const { Bot } = require(join(dirname(require.resolve('qq-official-bot/package.json')), 'lib/bot.js'));
    const bot = new Bot({ mode: 'websocket', appid: 'fixture', secret: 'fixture', apiBaseUrl: origin, timeout: 1000 });
    const ledger = new QqPassiveReplyLedger();
    ledger.record('private', 'user', { id: 'source' });
    try {
      expect(await deliveryOutcome(sendQqMessages({ bot, ledger, activeGate: new QqActiveMessageGate(), log: () => undefined }, {
        conversation: { endpoint: { id: 'qq', adapter: 'qq' }, kind: 'private', id: 'user' }, messages: ['hello'],
      }))).toMatchObject(outcome);
      expect(requests).toBe(submitted);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
