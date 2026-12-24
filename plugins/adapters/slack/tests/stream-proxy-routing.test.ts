import tls from 'node:tls';
import { SocketModeClient } from '@slack/socket-mode';
import { slackSocketConnectionError } from '../src/socket-error.js';
import { createSlackStreamDispatcher } from '../src/stream-proxy.js';

const logger = { debug() {}, info() {}, warn() {}, error() {}, setLevel() {}, getLevel() { return 'error'; }, setName() {} };

it.each(['changed.gateway.test', 'slack.com'])('rejects unmatched real Socket Mode destination %s without direct TLS bypass', async hostname => {
  const connector = vi.spyOn(tls, 'connect');
  const stream = createSlackStreamDispatcher({ port: 18443, serverName: 'gateway.test' });
  const client = new SocketModeClient({ appToken: 'xapp-fixture', autoReconnectEnabled: false, logger: logger as never,
    dispatcher: stream.dispatcher });
  vi.spyOn(client as unknown as { retrieveWSSURL(): Promise<string> }, 'retrieveWSSURL')
    .mockResolvedValue(`wss://${hostname}/socket?ticket=fixture`);
  const failed = new Promise(resolve => client.on('error', resolve));
  try {
    await client.start().catch(() => {});
    await failed;
    expect(slackSocketConnectionError(stream.connectError).message).toContain('fault proxy refused');
    expect(connector).not.toHaveBeenCalled();
  } finally { stream.destroy(); connector.mockRestore(); }
});
