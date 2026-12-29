/** ADR 0058 P5: a refused corpId / corpSecret must reach the Console as an `auth` start failure. */
import { afterEach, expect, it, vi } from 'vitest';
import { httpHostToken } from '@zhin.js/http';
import { createHttpHost } from '@zhin.js/http/node';
import { defineAdapter } from 'zhin.js/adapter';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { WecomAdapter } from '../src/adapter.js';

const config = { id: 'bot', corpId: 'corp', agentId: '1000002', agentSecret: 'agent-secret-value',
  token: 'callback-token-value', encodingAESKey: Buffer.alloc(32, 7).toString('base64').replace(/=+$/, '') };

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  [40013, 'invalid corpid, hint: [1], from ip: 192.0.2.1', { category: 'auth', code: 'invalid_credential' }],
  [40001, '不合法的secret参数', { category: 'auth', code: 'invalid_credential' }],
  [-1, 'system busy', { category: 'unknown' }],
])('classifies a start refused with errcode %s', async (errcode, errmsg, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errcode, errmsg })));
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  const h = await createAdapterHarness(defineAdapter({ capabilities: ['inbound', 'outbound'], operations: ['recall'],
    createAdapter: context => new WecomAdapter(context) }),
    config, { name: 'wecom', resources: new Map([[httpHostToken.id, http]]) });
  try {
    await h.index.activate(new AbortController().signal);
    const failure = h.index.describe()[0]?.startFailure;
    expect(failure).toMatchObject(expected);
    expect(JSON.stringify(failure)).not.toContain(config.agentSecret);
  } finally { await h.stop(); await http.close(); }
});
