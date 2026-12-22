import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { EmailEndpoint } from '../src/endpoint.js';
import { resolveEmailConfig } from '../src/protocol.js';
import { defaultCreateImap, type EmailImapTransport } from '../src/transport.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';

const config = resolveEmailConfig({ id: 'fixture', smtp: { host: 'smtp.fixture', port: 465, secure: true, auth: { user: 'bot@example.com', pass: 'fixture' } },
  imap: { host: 'imap.fixture', port: 993, tls: true, user: 'bot@example.com', password: 'fixture' } });
const headers = (charset: string) => Buffer.from(`From: actor@example.com\r\nTo: bot@example.com\r\nMessage-ID: <m@example.com>\r\nSubject: probe\r\nContent-Type: text/plain; charset=${charset}\r\nContent-Transfer-Encoding: 8bit\r\n\r\n`);

it.each([
  ['UTF-8 text split inside a character', 'utf-8', Buffer.from('你好，世界')],
  ['8bit GBK text', 'gbk', Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7])],
])('decodes %s', async (_name, charset, body) => {
  const emitter = new EventEmitter();
  const transport = Object.assign(emitter, {
    connect: () => queueMicrotask(() => emitter.emit('ready')), end: vi.fn(),
    openBox: (_box: string, _rw: boolean, callback: (error: null, box: unknown) => void) => callback(null, { uidvalidity: 1 }),
    search: (_criteria: string[], callback: (error: null, uids: number[]) => void) => callback(null, [1]),
    fetch: () => {
      const fetch = new EventEmitter();
      queueMicrotask(() => {
        const message = new EventEmitter(); fetch.emit('message', message, 1);
        // One byte per chunk: every multi-byte character is split.
        const stream = Readable.from([headers(charset), ...[...body].map(byte => Buffer.from([byte]))]);
        message.emit('body', stream); message.emit('attributes', { uid: 1 });
        stream.once('end', () => { message.emit('end'); fetch.emit('end'); });
      });
      return fetch;
    },
  }) as unknown as EmailImapTransport;
  const receive = vi.fn(async (_event: { content?: string }) => undefined);
  const endpoint = await createEndpointHarness(() => new EmailEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'email'), config,
    createImap: () => transport, createSmtp: () => ({ verify: vi.fn(async () => {}), sendMail: vi.fn(async () => ({ messageId: 'fixture' })), close: vi.fn() }) }),
  { capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway({ receive }) });
  try {
    await endpoint.start(); endpoint.open();
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]![0].content).toContain('你好，世界');
  } finally { await endpoint.stop(); }
});

it('lets a dead IMAP link time out, later than the 5-minute IDLE refresh', () => {
  const imap = defaultCreateImap(config.imap) as unknown as { _config: { socketTimeout: number } };
  expect(imap._config.socketTimeout).toBe(6 * 60_000);
});
