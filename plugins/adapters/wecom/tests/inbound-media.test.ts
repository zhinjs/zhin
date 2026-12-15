import { describe, expect, it, vi } from 'vitest';
import {
  createWecomInboundMediaFetcher,
  parseVerifiedWecomMediaUrl,
  type WecomInboundMediaFetch,
} from '../src/inbound-media.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('WeCom inbound media fetcher', () => {
  it('validates only HTTPS WeCom media API URLs', () => {
    expect(parseVerifiedWecomMediaUrl('https://qyapi.weixin.qq.com/cgi-bin/media/get?media_id=abc')).toBeDefined();
    expect(parseVerifiedWecomMediaUrl('https://qyapi.weixin.qq.com/cgi-bin/media/get/jssdk?media_id=abc')).toBeDefined();

    expect(parseVerifiedWecomMediaUrl('http://qyapi.weixin.qq.com/cgi-bin/media/get?media_id=abc')).toBeUndefined();
    expect(parseVerifiedWecomMediaUrl('https://qyapi.weixin.qq.com/cgi-bin/user/get?userid=1')).toBeUndefined();
    expect(parseVerifiedWecomMediaUrl('https://cdn.example.com/cgi-bin/media/get?media_id=abc')).toBeUndefined();
    expect(parseVerifiedWecomMediaUrl('https://qyapi.weixin.qq.com.evil.com/cgi-bin/media/get?media_id=abc')).toBeUndefined();
  });

  it('attaches active access_token only to verified WeCom media URLs and rejects JSON errors or oversized payloads', async () => {
    const getAccessToken = vi.fn(async () => 'wecom-fresh-token');
    const fetchImpl = vi.fn<WecomInboundMediaFetch>(async (url) => {
      if (url.includes('json-err')) {
        return new Response(JSON.stringify({ errcode: 40007, errmsg: 'invalid media_id' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('too-big')) {
        return new Response(Buffer.alloc(2048), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': '2048' },
        });
      }
      return new Response(Buffer.from(PNG_BYTES), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });

    const fetcher = createWecomInboundMediaFetcher({
      getAccessToken,
      fetchImpl,
      maxBytes: 1024,
    });

    // Unrecognized host must never request token or call fetch.
    expect(await fetcher('https://cdn.example.com/image.png')).toBeUndefined();
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();

    // Verified WeCom media URL refreshes access_token query param and returns bytes.
    const ok = await fetcher('https://qyapi.weixin.qq.com/cgi-bin/media/get?access_token=stale&media_id=m123');
    expect(ok).toEqual({ bytes: Buffer.from(PNG_BYTES), contentType: 'image/png' });
    const [calledUrl, calledInit] = fetchImpl.mock.calls[0]!;
    const parsedCalled = new URL(calledUrl);
    expect(parsedCalled.searchParams.get('access_token')).toBe('wecom-fresh-token');
    expect(parsedCalled.searchParams.get('media_id')).toBe('m123');
    expect(calledInit?.redirect).toBe('manual');

    // JSON error and oversized responses return undefined.
    expect(await fetcher('https://qyapi.weixin.qq.com/cgi-bin/media/get?media_id=json-err')).toBeUndefined();
    expect(await fetcher('https://qyapi.weixin.qq.com/cgi-bin/media/get?media_id=too-big')).toBeUndefined();
  });
});
