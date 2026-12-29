/** ADR 0058 P5: a refused Bot Token must reach the Console as an `auth` start failure. */
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { httpHostToken } from '@zhin.js/http';
import { createHttpHost } from '@zhin.js/http/node';
import { defineAdapter } from 'zhin.js/adapter';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { SlackAdapter } from '../src/adapter.js';
import { SlackEndpoint, type SlackSocketLike } from '../src/endpoint.js';
import { resolveSlackConfig } from '../src/protocol.js';
import { slackBotTokenError } from '../src/socket-error.js';

const TOKEN = 'xoxb-fixture-bot-token';
const secrets = { token: TOKEN, signingSecret: 'fixture-signing-secret', appToken: 'xapp-fixture-app-token' };

/** Start one account against a local Slack Web API that answers every call with `reply`. */
async function startFailure(mode: 'http' | 'socket', reply: { status?: number; body: unknown }) {
  const api = createServer((_request, response) => {
    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(reply.body));
  }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  const webOptions = { slackApiUrl: `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/` };
  const socket = Object.assign(new EventEmitter(), { start: async () => {}, disconnect: async () => {} });
  class LocalSlackAdapter extends SlackAdapter {
    protected override createEndpoint(...[input, execution]: Parameters<SlackAdapter['createEndpoint']>): SlackEndpoint {
      return new SlackEndpoint({ id: execution.canonicalId, config: resolveSlackConfig(input), webOptions, http,
        createSocket: () => socket as unknown as SlackSocketLike });
    }
  }
  const h = await createAdapterHarness(defineAdapter({ capabilities: ['inbound', 'outbound'], operations: ['recall', 'edit', 'reaction'],
    createAdapter: context => new LocalSlackAdapter(context) }),
    { id: 'bot', mode, ...secrets }, { name: 'slack', resources: new Map([[httpHostToken.id, http]]) });
  try {
    await h.index.activate(new AbortController().signal);
    return h.index.describe()[0]?.startFailure;
  } finally {
    await h.stop(); await http.close();
    api.closeAllConnections(); api.close();
  }
}

it.each(['http', 'socket'] as const)('classifies a refused Bot Token as auth in %s mode', async (mode) => {
  const failure = await startFailure(mode, { body: { ok: false, error: 'invalid_auth' } });
  expect(failure).toMatchObject({ category: 'auth', code: 'invalid_auth' });
  expect(JSON.stringify(failure)).not.toContain(TOKEN);
});

// `org_login_required`: the workspace is being migrated, the token is still valid.
it.each(['internal_error', 'org_login_required'])('does not blame the credentials for %s', async (error) => {
  const failure = await startFailure('http', { body: { ok: false, error } });
  expect(failure).toMatchObject({ category: 'unknown', code: 'slack_webapi_platform_error' });
});

it('rewrites only credential refusals and never keeps the SDK text', () => {
  for (const code of ['not_authed', 'token_revoked', 'token_expired', 'account_inactive']) {
    const error = slackBotTokenError({ message: `An API error occurred: ${code} ${TOKEN}`, data: { ok: false, error: code } }) as Error;
    expect(error.message).toBe(`Slack Bot Token auth failed (${code}): verify Bot Token (401)`);
  }
  const network = new Error('fetch failed');
  expect(slackBotTokenError(network)).toBe(network);
});
