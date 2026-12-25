import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/http/node';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import { WecomEndpoint } from '../src/endpoint.js';
import {
  formatInboundContent,
  formatOutboundBody,
  getAesKey,
  parseXmlMessage,
  resolveWecomConfig,
  verifySignature,
  type WecomEndpointConfig,
  type WecomMessage,
} from '../src/protocol.js';
import { connectionFailures, deliveryOutcome } from '../../test-utils/connection-failure.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];

/** 32-byte key → 43-char EncodingAESKey (no padding). */
const AES_KEY_RAW = Buffer.alloc(32, 7);
const ENCODING_AES_KEY = AES_KEY_RAW.toString('base64').replace(/=+$/, '');
const CORP_ID = 'wwtestcorpid';
const TOKEN = 'wecom-test-token';

const baseConfig = resolveWecomConfig({
  id: 'test-wecom-bot',
  corpId: CORP_ID, agentId: '100001',
  agentSecret: 'test-agent-secret',
  token: TOKEN,
  encodingAESKey: ENCODING_AES_KEY,
  webhookPath: '/wecom/callback',
  apiBaseUrl: 'https://qyapi.weixin.qq.com',
});

function encryptPlain(plain: string, corpId = CORP_ID): string {
  const aesKey = getAesKey(ENCODING_AES_KEY);
  const iv = aesKey.subarray(0, 16);
  const random = randomBytes(16);
  const msgBuf = Buffer.from(plain, 'utf8');
  const corpBuf = Buffer.from(corpId, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(msgBuf.length, 0);
  const plaintext = Buffer.concat([random, lenBuf, msgBuf, corpBuf]);
  const padLen = 32 - (plaintext.length % 32);
  const padded = Buffer.concat([plaintext, Buffer.alloc(padLen, padLen)]);
  const cipher = createCipheriv('aes-256-cbc', aesKey, iv);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
}

function msgSignature(encrypt: string, timestamp: string, nonce: string): string {
  return createHash('sha1')
    .update([TOKEN, timestamp, nonce, encrypt].sort().join(''))
    .digest('hex');
}

function textMessage(overrides: Partial<WecomMessage> = {}): WecomMessage {
  return {
    ToUserName: 'wwbot',
    FromUserName: 'user001',
    CreateTime: 1_700_000_000,
    MsgType: 'text',
    Content: 'hello',
    MsgId: 'msg-1',
    ...overrides,
  };
}

function privateConversation(id: string) {
  return {
    endpoint: { id: 'wecom-endpoint', adapter: 'wecom' },
    kind: 'private' as const,
    id,
  };
}

function mockFetchOk(messageId = 'sent-1'): ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string) => {
    if (String(url).includes('/gettoken')) {
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({ errcode: 0, access_token: 'tok', expires_in: 7200 }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({ errcode: 0, msgid: messageId }),
    };
  });
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

describe('wecom protocol helpers', () => {
  it('resolves plugin config with defaults', () => {
    const resolved = resolveWecomConfig({
      id: 'wecom-bot',
      corpId: 'c', agentId: '100001',
      agentSecret: 's',
      token: 't',
      encodingAESKey: ENCODING_AES_KEY,
    });
    expect(resolved.webhookPath).toBe('/wecom/callback');
    expect(resolved.apiBaseUrl).toBe('https://qyapi.weixin.qq.com');
    expect(resolved.id).toBe('wecom-bot');
  });

  it('requires one expanded endpoint config without environment or nested fallbacks', () => {
    vi.stubEnv('WECOM_CORP_ID', 'legacy-corp');
    vi.stubEnv('WECOM_AGENT_SECRET', 'legacy-secret');
    vi.stubEnv('WECOM_TOKEN', 'legacy-token');
    vi.stubEnv('WECOM_AES_KEY', ENCODING_AES_KEY);
    expect(() => resolveWecomConfig({
      id: 'wecom-bot',
      corpId: '', agentId: '100001',
      agentSecret: '',
      token: '',
      encodingAESKey: '',
    })).toThrow(/non-empty corpId/);
    expect(() => resolveWecomConfig({
      endpoints: [{
        id: 'nested-bot',
        corpId: 'nested-corp', agentId: '100001',
        agentSecret: 'nested-secret',
        token: 'nested-token',
        encodingAESKey: ENCODING_AES_KEY,
      }],
    } as unknown as WecomEndpointConfig)).toThrow(/non-empty id/);
  });

  it('verifies SHA1 msg_signature', () => {
    const timestamp = '1409659589';
    const nonce = '263014780';
    const encrypt = 'cipher-text';
    const signature = msgSignature(encrypt, timestamp, nonce);
    expect(verifySignature(TOKEN, timestamp, nonce, encrypt, signature)).toBe(true);
    expect(verifySignature(TOKEN, timestamp, nonce, encrypt, 'bad')).toBe(false);
    // 等长但内容被篡改 / 长度不符 / 大小写不一致均须拒绝（timingSafeEqual）
    expect(verifySignature(TOKEN, timestamp, nonce, encrypt, '0'.repeat(40))).toBe(false);
    expect(verifySignature(TOKEN, timestamp, nonce, encrypt, signature.slice(2))).toBe(false);
    expect(verifySignature(TOKEN, timestamp, nonce, encrypt, signature.toUpperCase())).toBe(false);
  });

  it('parses XML text messages', () => {
    const xml = [
      '<xml>',
      '<ToUserName><![CDATA[wwbot]]></ToUserName>',
      '<FromUserName><![CDATA[user001]]></FromUserName>',
      '<CreateTime>1700000000</CreateTime>',
      '<MsgType><![CDATA[text]]></MsgType>',
      '<Content><![CDATA[hi]]></Content>',
      '<MsgId>42</MsgId>',
      '</xml>',
    ].join('');
    expect(parseXmlMessage(xml)).toEqual(expect.objectContaining({
      MsgType: 'text',
      Content: 'hi',
      FromUserName: 'user001',
      MsgId: '42',
    }));
  });

  it('formats inbound content by msg type', () => {
    expect(formatInboundContent(textMessage())).toBe('hello');
    expect(formatInboundContent(textMessage({
      MsgType: 'event',
      Event: 'enter_agent',
      Content: undefined,
    }))).toContain('enter_agent');
    expect(formatInboundContent(textMessage({
      MsgType: 'image',
      PicUrl: 'https://x/y.png',
      Content: undefined,
    }))).toContain('https://x/y.png');
  });

  it('formats outbound string and segment payloads', () => {
    expect(formatOutboundBody('pong')).toEqual({
      msgtype: 'text',
      data: { content: 'pong' },
    });
    expect(formatOutboundBody([
      { type: 'text', data: { text: 'hi' } },
      { type: 'at', data: { id: 'u1' } },
    ])).toEqual({
      msgtype: 'text',
      data: { content: 'hi<@u1>' },
    });
    expect(formatOutboundBody([
      { type: 'markdown', data: { content: '# title' } },
    ])).toEqual({
      msgtype: 'markdown',
      data: { content: '# title' },
    });
    // media_id 由 endpoint 物化写入（内部 wire）；legacy file/url 字段不再被读取
    expect(formatOutboundBody([
      { type: 'image', data: { media_id: 'MID_1' } },
    ])).toEqual({ msgtype: 'image', data: { media_id: 'MID_1' } });
    expect(formatOutboundBody([
      { type: 'image', data: { file: 'MID_LEGACY' } },
    ])).toEqual({ msgtype: 'image', data: { media_id: undefined } });
  });
});

describe('wecom plugin runtime adapter', () => {
  it('GET verification decrypts echostr when signature is valid', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const gateway: OutboundMessageService = {
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    };
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway,
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway(gateway, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const timestamp = '1409659589';
    const nonce = '263014780';
    const plain = '1616140317555161061';
    const echostr = encryptPlain(plain);
    const signature = msgSignature(echostr, timestamp, nonce);
    const res = await fetch(
      `http://127.0.0.1:${port}/wecom/callback?msg_signature=${signature}&timestamp=${timestamp}&nonce=${nonce}&echostr=${encodeURIComponent(echostr)}`,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(plain);
    await endpoint.stop();
  });

  it('POST webhook with valid signature admits via OutboundMessageService when open', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway,
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway(gateway, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const inner = [
      '<xml>',
      '<ToUserName><![CDATA[wwbot]]></ToUserName>',
      '<FromUserName><![CDATA[user001]]></FromUserName>',
      '<CreateTime>1700000000</CreateTime>',
      '<MsgType><![CDATA[text]]></MsgType>',
      '<Content><![CDATA[hello]]></Content>',
      '<MsgId>msg-1</MsgId>',
      '</xml>',
    ].join('');
    const encrypt = encryptPlain(inner);
    const timestamp = '1700000000';
    const nonce = 'n1';
    const signature = msgSignature(encrypt, timestamp, nonce);
    const body = `<xml><Encrypt><![CDATA[${encrypt}]]></Encrypt></xml>`;
    const res = await fetch(
      `http://127.0.0.1:${port}/wecom/callback?msg_signature=${signature}&timestamp=${timestamp}&nonce=${nonce}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body,
      },
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('success');
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'private', id: 'user001' }),
      message: expect.objectContaining({ id: 'msg-1' }),
      content: 'hello',
      sender: expect.objectContaining({ id: 'user001' }),
    }));
    await endpoint.stop();
  });

  it('rejects webhook with invalid signature', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: { receive, send: vi.fn(async () => 'sent') },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const encrypt = encryptPlain('<xml/>');
    const body = `<xml><Encrypt><![CDATA[${encrypt}]]></Encrypt></xml>`;
    const res = await fetch(
      `http://127.0.0.1:${port}/wecom/callback?msg_signature=bad&timestamp=1&nonce=n`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body,
      },
    );
    expect(res.status).toBe(403);
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('does not admit when closed', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: { receive, send: vi.fn(async () => 'sent') },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    // intentionally not open()
    endpoint.endpoint.admit(textMessage());
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('send posts message/send with access token', async () => {
    const fetchMock = mockFetchOk('out-42');
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchMock,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    const id = await endpoint.send({ conversation: privateConversation('user001'), payload: 'pong' });
    expect(id).toBe('out-42');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/cgi-bin/message/send'),
      expect.objectContaining({ method: 'POST' }),
    );
    await endpoint.stop();
  });

  it('send image 段经 media/upload 物化为 media_id', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/gettoken')) {
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({ errcode: 0, access_token: 'tok', expires_in: 7200 }),
        };
      }
      if (String(url).includes('/cgi-bin/media/upload')) {
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({ errcode: 0, type: 'image', media_id: 'MID_9', created_at: '1' }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({ errcode: 0, msgid: 'out-9' }),
      };
    });
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchMock,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    const id = await endpoint.send({
      conversation: privateConversation('user001'),
      payload: [
        {
          type: 'image',
          data: {
            media: {
              kind: 'base64',
              value: Buffer.from('png-bytes').toString('base64'),
              mime_type: 'image/png',
            },
          },
        },
      ],
    });
    expect(id).toBe('out-9');
    const uploadCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/media/upload'));
    expect(uploadCall).toBeDefined();
    expect(String(uploadCall![0])).toContain('type=image');
    expect(uploadCall![1]!.body).toBeInstanceOf(FormData);
    const sendCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/message/send'));
    const sendBody = JSON.parse(String(sendCall![1]!.body)) as Record<string, unknown>;
    expect(sendBody).toMatchObject({
      msgtype: 'image',
      touser: 'user001',
      image: { media_id: 'MID_9' },
    });
    await endpoint.stop();
  });

  it('send image 段 kind=file 直用为 media_id，不经 upload', async () => {
    const fetchMock = mockFetchOk('out-11');
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchMock,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    const id = await endpoint.send({
      conversation: privateConversation('user001'),
      payload: [
        { type: 'image', data: { media: { kind: 'file', value: 'MID_DIRECT' } } },
      ],
    });
    expect(id).toBe('out-11');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/media/upload'))).toBe(false);
    const sendCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/message/send'));
    const sendBody = JSON.parse(String(sendCall![1]!.body)) as Record<string, unknown>;
    expect(sendBody).toMatchObject({
      msgtype: 'image',
      touser: 'user001',
      image: { media_id: 'MID_DIRECT' },
    });
    await endpoint.stop();
  });

  it('无 canonical media 的 image 段 warn 并丢弃，其余文本照常发送', async () => {
    const fetchMock = mockFetchOk('out-12');
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchMock,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    const id = await endpoint.send({
      conversation: privateConversation('user001'),
      payload: [
        { type: 'image', data: { url: 'https://legacy.example/a.png' } },
        { type: 'text', data: { text: 'hi' } },
      ],
    });
    expect(id).toBe('out-12');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/media/upload'))).toBe(false);
    const sendCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/message/send'));
    const sendBody = JSON.parse(String(sendCall![1]!.body)) as Record<string, unknown>;
    expect(sendBody).toMatchObject({
      msgtype: 'text',
      touser: 'user001',
      text: { content: 'hi' },
    });
    await endpoint.stop();
  });

  it('图片上传失败降级为文本，不阻断发送', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/gettoken')) {
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({ errcode: 0, access_token: 'tok', expires_in: 7200 }),
        };
      }
      if (String(url).includes('/cgi-bin/media/upload')) {
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({ errcode: 40013, errmsg: 'invalid corpid' }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({ errcode: 0, msgid: 'out-10' }),
      };
    });
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchMock,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    const id = await endpoint.send({
      conversation: privateConversation('user001'),
      payload: [
        {
          type: 'image',
          data: {
            media: { kind: 'base64', value: 'QUJD', mime_type: 'image/png' },
            alt: '报表图',
          },
        },
      ],
    });
    expect(id).toBe('out-10');
    const sendCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/message/send'));
    const sendBody = JSON.parse(String(sendCall![1]!.body)) as Record<string, unknown>;
    expect(sendBody).toMatchObject({
      msgtype: 'text',
      text: { content: '报表图' },
    });
    await endpoint.stop();
  });

  it('projects the actual Endpoint through the owning AdapterIndex', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new WecomEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'wecom'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
    await endpoint.start();
    await http.listen();
    expect(endpoint.index.client('test-endpoint', endpoint.canonicalId))
      .toBe(endpoint.endpoint);
    await endpoint.stop();
  });
});


it('uses each send operation language for link defaults while preserving explicit titles', async () => {
  const fetchMock = mockFetchOk();
  const http = createHttpHost();
  hosts.push(http);
  const gateway = { receive: vi.fn(async () => ({ matched: false })), send: vi.fn(async () => 'sent') };
  const endpoint = await createEndpointHarness(() => new WecomEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'wecom'), gateway, http, config: baseConfig, fetch: fetchMock }), { gateway: createTestEventGateway(gateway, undefined), capabilities: ['inbound', 'outbound'], operations: ['recall'] });
  await endpoint.start();
  try {
    for (const [locale, title] of [['en', undefined], ['zh-CN', undefined], ['en', '用户标题']] as const) {
      await endpoint.send({ locale, conversation: privateConversation('person'), payload: [{ type: 'link', data: { url: 'https://example.com', ...(title ? { title } : {}) } }] });
    }
    const bodies = fetchMock.mock.calls.filter(call => String(call[0]).includes('/message/send')).map(call => JSON.parse(call[1].body));
    expect(bodies.map(body => body.news.articles[0].title)).toEqual(['Link', '链接', '用户标题']);
    expect(bodies.map(body => body.touser)).toEqual(['person', 'person', 'person']);
  } finally { await endpoint.stop(); }
});

it('aborts an upload through its real request signal and does not send a fallback message after cancellation', async () => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }); hosts.push(http);
  const response = (data: unknown) => ({ ok: true, status: 200, text: async () => '', json: async () => data });
  let uploadSignal: AbortSignal | undefined;
  const fetch = vi.fn((url: string, init?: { signal?: AbortSignal }) => {
    if (url.includes('/cgi-bin/gettoken')) return Promise.resolve(response({ access_token: 'synthetic', expires_in: 7200, errcode: 0 }));
    if (url.includes('/cgi-bin/media/upload')) {
      uploadSignal = init?.signal;
      return new Promise<never>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    }
    return Promise.resolve(response({ errcode: 0, msgid: 'unexpected-fallback' }));
  });
  const endpoint = await createEndpointHarness(() => new WecomEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'wecom'), http, config: baseConfig, fetch }), { capabilities: ['inbound', 'outbound'], operations: ['recall'] });
  await endpoint.start(); const caller = new AbortController();
  const sending = endpoint.send({ conversation: { endpoint: { adapter: 'wecom', id: endpoint.canonicalId }, kind: 'private', id: 'user' }, signal: caller.signal,
    payload: [{ type: 'image', data: { alt: 'must not be posted', media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } }] }).then(value => ({ value }), error => ({ error }));
  try {
    await vi.waitFor(() => expect(uploadSignal).toBeDefined()); caller.abort();
    await expect(sending).resolves.toMatchObject({ error: { disposition: 'not_sent' } }); expect(uploadSignal?.aborted).toBe(true);
    expect(fetch.mock.calls.some(([url]) => url.includes('/message/'))).toBe(false);
  } finally { await endpoint.stop(); await sending; }
});

it.each(connectionFailures)('reports a $name connection by what is known about the send', async ({ fail, outcome }) => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }); hosts.push(http);
  const fetch = vi.fn(async (url: string) => url.includes('/cgi-bin/message/') ? fail()
    : { ok: true, status: 200, text: async () => '', json: async () => ({ access_token: 'synthetic', expires_in: 7200, errcode: 0 }) });
  const endpoint = await createEndpointHarness(() => new WecomEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'wecom'), http, config: baseConfig, fetch }), { capabilities: ['inbound', 'outbound'], operations: ['recall'] });
  await endpoint.start();
  try {
    expect(await deliveryOutcome(endpoint.send({ conversation: { endpoint: { adapter: 'wecom', id: endpoint.canonicalId }, kind: 'private', id: 'user' }, payload: 'hello' }))).toMatchObject(outcome);
    expect(fetch.mock.calls.filter(([url]) => url.includes('/message/'))).toHaveLength(1);
  } finally { await endpoint.stop(); }
});
