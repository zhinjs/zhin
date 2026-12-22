import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WeixinIlinkStateStore } from '../src/credentials.js';
import { IlinkClientMetadata } from '../src/ilink-meta.js';
import { loginWithQr } from '../src/login.js';
import { resolveWeixinIlinkConfig } from '../src/protocol.js';
import { loginWithIlinkQr } from '../../../../packages/toolkit/create-zhin/src/wizard/weixin-ilink-login.js';

interface CapturedRequest {
  readonly url: string;
  readonly method: string | undefined;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function createScriptedFetch(steps: Array<{ match: string; response: Record<string, unknown> }>) {
  const captured: CapturedRequest[] = [];
  let pollCount = 0;

  const fetchImpl = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) {
        headers[key] = value;
      }
    }
    captured.push({
      url,
      method: init?.method,
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });

    if (url.includes('get_bot_qrcode')) {
      const qr = steps.find((step) => step.match === 'qr')!;
      return new Response(JSON.stringify(qr.response), { status: 200 });
    }
    const pollSteps = steps.filter((step) => step.match === 'poll');
    const step = pollSteps[Math.min(pollCount, pollSteps.length - 1)]!;
    pollCount += 1;
    return new Response(JSON.stringify(step.response), { status: 200 });
  });

  return { fetchImpl: fetchImpl as unknown as typeof fetch, captured };
}

describe('weixin-ilink QR login parity between adapter and scaffold-wizard', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'weixin-ilink-parity-'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('sends identical headers, base_info payload, polling requests, and redirect handling', async () => {
    const script = [
      { match: 'qr', response: { qrcode: 'qr-parity-1', qrcode_img_content: 'https://qr.mock/parity-1' } },
      { match: 'poll', response: { status: 'wait' } },
      { match: 'poll', response: { status: 'scaned_but_redirect', redirect_host: 'redirect.weixin.mock' } },
      {
        match: 'poll',
        response: {
          status: 'confirmed',
          bot_token: 'tok-parity',
          ilink_user_id: 'u-parity',
          ilink_endpoint_id: 'b-parity',
        },
      },
    ];

    const adapterTransport = createScriptedFetch(script);
    vi.stubGlobal('fetch', adapterTransport.fetchImpl);

    const metadata = new IlinkClientMetadata({ version: '1.2.3' });
    const adapterCreds = await loginWithQr(
      resolveWeixinIlinkConfig({ id: 'parity-bot', baseUrl: 'https://ilinkai.weixin.qq.com', dataDir }),
      metadata,
      new WeixinIlinkStateStore('parity-bot', dataDir),
    );

    const wizardTransport = createScriptedFetch(script);
    const wizardCreds = await loginWithIlinkQr({
      baseUrl: 'https://ilinkai.weixin.qq.com',
      version: '1.2.3',
      fetchImpl: wizardTransport.fetchImpl,
      sleep: () => Promise.resolve(),
      onQrCode: () => {},
    });

    expect(wizardCreds).toEqual({
      botToken: adapterCreds.botToken,
      ilinkUserId: adapterCreds.ilinkUserId,
      ilinkBotId: adapterCreds.ilinkBotId,
      baseUrl: adapterCreds.baseUrl,
    });

    expect(wizardTransport.captured).toHaveLength(adapterTransport.captured.length);

    for (let i = 0; i < adapterTransport.captured.length; i += 1) {
      const adapterReq = adapterTransport.captured[i]!;
      const wizardReq = wizardTransport.captured[i]!;
      expect(wizardReq.url).toBe(adapterReq.url);
      expect(wizardReq.method).toBe(adapterReq.method);
      expect(wizardReq.body).toEqual(adapterReq.body);

      const { ['X-WECHAT-UIN']: adapterUin, ...adapterRestHeaders } = adapterReq.headers;
      const { ['X-WECHAT-UIN']: wizardUin, ...wizardRestHeaders } = wizardReq.headers;
      expect(wizardRestHeaders).toEqual(adapterRestHeaders);

      if (adapterUin !== undefined || wizardUin !== undefined) {
        expect(typeof wizardUin).toBe('string');
        expect(Buffer.from(wizardUin!, 'base64').toString('utf-8')).toMatch(/^\d+$/u);
        expect(Buffer.from(adapterUin!, 'base64').toString('utf-8')).toMatch(/^\d+$/u);
      }
    }
  });
});
