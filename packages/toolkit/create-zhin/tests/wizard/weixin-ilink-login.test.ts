import { describe, expect, it, vi } from 'vitest';
import {
  IlinkQrLoginError,
  loginWithIlinkQr,
} from '../../src/wizard/weixin-ilink-login.js';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function fetchSequence(steps: Array<Record<string, unknown>>): typeof fetch {
  let index = 0;
  return vi.fn(async () => {
    const step = steps[Math.min(index, steps.length - 1)]!;
    index += 1;
    return jsonResponse(step);
  }) as unknown as typeof fetch;
}

const noSleep = () => Promise.resolve();

describe('loginWithIlinkQr', () => {
  it('completes the QR flow and returns the bot token', async () => {
    const fetchImpl = fetchSequence([
      { qrcode: 'qr-id-1', qrcode_img_content: 'https://qr.example/abc' },
      { status: 'wait' },
      { status: 'scaned' },
      { status: 'confirmed', bot_token: 'tok-1', ilink_user_id: 'u-1', ilink_endpoint_id: 'b-1' },
    ]);
    const urls: string[] = [];
    const statuses: string[] = [];
    const result = await loginWithIlinkQr({
      fetchImpl,
      sleep: noSleep,
      onQrCode: (url) => { urls.push(url); },
      onStatus: (status) => { statuses.push(status); },
    });

    expect(urls).toEqual(['https://qr.example/abc']);
    expect(statuses).toContain('scaned');
    expect(result).toMatchObject({
      botToken: 'tok-1',
      ilinkUserId: 'u-1',
      ilinkBotId: 'b-1',
      baseUrl: 'https://ilinkai.weixin.qq.com',
    });
  });

  it('follows scaned_but_redirect to the redirect host', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('get_bot_qrcode')) {
        return jsonResponse({ qrcode: 'qr-2', qrcode_img_content: 'https://qr.example/def' });
      }
      if (url.startsWith('https://ilinkai.weixin.qq.com/') || url === 'https://ilinkai.weixin.qq.com') {
        return jsonResponse({ status: 'scaned_but_redirect', redirect_host: 'redirect.weixin.qq.com' });
      }
      return jsonResponse({ status: 'confirmed', bot_token: 'tok-2' });
    }) as unknown as typeof fetch;

    const result = await loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} });
    expect(result.botToken).toBe('tok-2');
    expect(result.baseUrl).toBe('https://redirect.weixin.qq.com');
    expect(calls.some((u) => u.startsWith('https://redirect.weixin.qq.com/') || u === 'https://redirect.weixin.qq.com')).toBe(true);
  });

  it('throws expired reason when the QR code expires', async () => {
    const fetchImpl = fetchSequence([
      { qrcode: 'qr-3', qrcode_img_content: 'https://qr.example/ghi' },
      { status: 'expired' },
    ]);
    await expect(loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} }))
      .rejects.toMatchObject({ name: 'IlinkQrLoginError', reason: 'expired' });
  });

  it('throws protocol reason when confirmed without bot_token', async () => {
    const fetchImpl = fetchSequence([
      { qrcode: 'qr-4', qrcode_img_content: 'https://qr.example/jkl' },
      { status: 'confirmed' },
    ]);
    await expect(loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} }))
      .rejects.toMatchObject({ reason: 'protocol' });
  });

  it('throws timeout when the deadline passes without confirmation', async () => {
    const fetchImpl = fetchSequence([
      { qrcode: 'qr-5', qrcode_img_content: 'https://qr.example/mno' },
      { status: 'wait' },
    ]);
    await expect(loginWithIlinkQr({
      fetchImpl,
      sleep: noSleep,
      onQrCode: () => {},
      timeoutMs: 1,
    })).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('wraps QR fetch failures as network reason', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    await expect(loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} }))
      .rejects.toBeInstanceOf(IlinkQrLoginError);
  });

  it('sends required iLink headers and base_info on QR fetch and status polling', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const responses = [
      { qrcode: 'qr-hdr', qrcode_img_content: 'https://qr.example/hdr' },
      { status: 'wait' },
      { status: 'confirmed', bot_token: 'tok-hdr', ilink_user_id: 'u-hdr', ilink_endpoint_id: 'b-hdr' },
    ];
    let index = 0;
    const fetchImpl = vi.fn(async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      const body = responses[Math.min(index, responses.length - 1)]!;
      index += 1;
      return {
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response;
    }) as unknown as typeof fetch;

    const result = await loginWithIlinkQr({
      baseUrl: 'https://ilinkai.weixin.qq.com/',
      version: '1.2.3',
      fetchImpl,
      sleep: noSleep,
      onQrCode: () => {},
    });

    expect(result).toEqual({
      botToken: 'tok-hdr',
      ilinkUserId: 'u-hdr',
      ilinkBotId: 'b-hdr',
      baseUrl: 'https://ilinkai.weixin.qq.com/',
    });

    const [qrCall, pollCall] = calls;
    expect(qrCall?.url).toBe('https://ilinkai.weixin.qq.com/ilink/bot/get_bot_qrcode?bot_type=3');
    expect(qrCall?.init?.method).toBe('POST');
    const qrHeaders = qrCall?.init?.headers as Record<string, string>;
    expect(qrHeaders['Content-Type']).toBe('application/json');
    expect(qrHeaders.AuthorizationType).toBe('ilink_bot_token');
    expect(qrHeaders['iLink-App-Id']).toBe('bot');
    expect(qrHeaders['iLink-App-ClientVersion']).toBe(String((1 << 16) | (2 << 8) | 3));
    const decodedUin = Buffer.from(qrHeaders['X-WECHAT-UIN']!, 'base64').toString('utf-8');
    expect(decodedUin).toMatch(/^\d+$/u);
    expect(JSON.parse(String(qrCall?.init?.body))).toEqual({
      local_token_list: [],
      base_info: {
        channel_version: '1.2.3',
        bot_agent: 'Zhin.js/1.2.3',
      },
    });

    expect(pollCall?.url).toBe('https://ilinkai.weixin.qq.com/ilink/bot/get_qrcode_status?qrcode=qr-hdr');
    expect(pollCall?.init?.method).toBe('GET');
    expect(pollCall?.init?.headers).toEqual({
      'iLink-App-Id': 'bot',
      'iLink-App-ClientVersion': String((1 << 16) | (2 << 8) | 3),
    });
  });

  it('continues waiting on transient HTTP errors during status polling and falls back from empty baseurl', async () => {
    let index = 0;
    const fetchImpl = vi.fn(async () => {
      index += 1;
      if (index === 1) return jsonResponse({ qrcode: 'qr-retry', qrcode_img_content: 'https://qr.example/retry' });
      if (index === 2) return jsonResponse({ error: 'gateway timeout' }, false, 504);
      return jsonResponse({ status: 'binded_redirect', bot_token: 'tok-binded', baseurl: '   ' });
    }) as unknown as typeof fetch;

    const result = await loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} });
    expect(result).toEqual({
      botToken: 'tok-binded',
      baseUrl: 'https://ilinkai.weixin.qq.com',
    });
  });

  it('trims padded bot_token returned on confirmation', async () => {
    let index = 0;
    const fetchImpl = vi.fn(async () => {
      index += 1;
      if (index === 1) return jsonResponse({ qrcode: 'qr-trim', qrcode_img_content: 'https://qr.example/trim' });
      return jsonResponse({ status: 'confirmed', bot_token: '  tok-trimmed  ', baseurl: '  https://ilinkai.weixin.qq.com/  ' });
    }) as unknown as typeof fetch;

    const result = await loginWithIlinkQr({ fetchImpl, sleep: noSleep, onQrCode: () => {} });
    expect(result).toEqual({
      botToken: 'tok-trimmed',
      baseUrl: 'https://ilinkai.weixin.qq.com/',
    });
  });

  it('aborts promptly when signal is aborted during polling', async () => {
    const controller = new AbortController();
    let pollSignal: AbortSignal | undefined;
    let rejectedByAbortEvent = false;
    const fetchImpl = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).includes('get_bot_qrcode')) {
        return jsonResponse({ qrcode: 'qr-abort', qrcode_img_content: 'https://qr.example/abort' });
      }
      pollSignal = init?.signal;
      if (!pollSignal) {
        throw new Error('Expected AbortSignal on poll fetch');
      }
      return await new Promise<Response>((_resolve, reject) => {
        const onAbort = () => {
          rejectedByAbortEvent = true;
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        };
        if (pollSignal!.aborted) {
          onAbort();
          return;
        }
        pollSignal!.addEventListener('abort', onAbort, { once: true });
        controller.abort();
      });
    }) as unknown as typeof fetch;

    await expect(loginWithIlinkQr({
      fetchImpl,
      timeoutMs: 100,
      sleep: noSleep,
      signal: controller.signal,
      onQrCode: () => {},
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(pollSignal).toBeDefined();
    expect(pollSignal?.aborted).toBe(true);
    expect(rejectedByAbortEvent).toBe(true);
  });
});
