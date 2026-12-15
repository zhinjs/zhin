import { describe, expect, it, vi } from 'vitest';
import {
  createLarkInboundMediaFetcher,
  parseVerifiedLarkMediaUrl,
  type LarkInboundMediaFetch,
} from '../src/inbound-media.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('Lark inbound media fetcher', () => {
  it('validates only HTTPS Lark/Feishu Open API endpoints', () => {
    expect(parseVerifiedLarkMediaUrl('https://open.feishu.cn/open-apis/im/v1/images/img_123')).toBeDefined();
    expect(parseVerifiedLarkMediaUrl('https://open.larksuite.com/open-apis/im/v1/messages/om_1/resources/fk_1?type=image')).toBeDefined();

    expect(parseVerifiedLarkMediaUrl('http://open.feishu.cn/open-apis/im/v1/images/img_123')).toBeUndefined();
    expect(parseVerifiedLarkMediaUrl('https://open.feishu.cn/document/home')).toBeUndefined();
    expect(parseVerifiedLarkMediaUrl('https://cdn.example.com/open-apis/im/v1/images/img_123')).toBeUndefined();
    expect(parseVerifiedLarkMediaUrl('https://open.feishu.cn.evil.com/open-apis/im/v1/images/img_123')).toBeUndefined();
    expect(parseVerifiedLarkMediaUrl('https://open.feishu.cn:8443/open-apis/im/v1/images/img_123')).toBeUndefined();
  });

  it('sends tenant Bearer token only to verified Lark Open API URLs and rejects JSON errors or oversized payloads', async () => {
    const getAccessToken = vi.fn(async () => 't-tenant-secret');
    const fetchImpl = vi.fn<LarkInboundMediaFetch>(async (url) => {
      if (url.includes('json-error')) {
        return new Response(JSON.stringify({ code: 99991663, msg: 'invalid token' }), {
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

    const fetcher = createLarkInboundMediaFetcher({
      getAccessToken,
      fetchImpl,
      maxBytes: 1024,
    });

    // Unrecognized host must never request token or call fetch.
    expect(await fetcher('https://cdn.example.com/photo.png')).toBeUndefined();
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();

    // Verified Lark URL succeeds with Bearer token.
    const ok = await fetcher('https://open.feishu.cn/open-apis/im/v1/messages/om_1/resources/img_1?type=image');
    expect(ok).toEqual({ bytes: Buffer.from(PNG_BYTES), contentType: 'image/png' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://open.feishu.cn/open-apis/im/v1/messages/om_1/resources/img_1?type=image',
      expect.objectContaining({
        headers: { Authorization: 'Bearer t-tenant-secret' },
        redirect: 'manual',
      }),
    );

    // JSON error response and oversized response return undefined.
    expect(await fetcher('https://open.larksuite.com/open-apis/im/v1/images/json-error')).toBeUndefined();
    expect(await fetcher('https://open.larksuite.com/open-apis/im/v1/images/too-big')).toBeUndefined();
  });
});
