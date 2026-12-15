import { describe, expect, it, vi } from 'vitest';
import {
  proxySafeMediaUrl,
  sniffImageMimeType,
  type MediaProxyDnsLookup,
  type MediaProxyFetch,
} from '../src/media-proxy.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]);
const WEBP_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const BMP_BYTES = Uint8Array.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00]);
const AVIF_BYTES = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18,
  0x66, 0x74, 0x79, 0x70, // ftyp
  0x61, 0x76, 0x69, 0x66, // avif
  0x00, 0x00, 0x00, 0x00,
  0x6d, 0x69, 0x66, 0x31,
  0x61, 0x76, 0x69, 0x66,
]);

const publicLookup: MediaProxyDnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];

function binaryResponse(bytes: Uint8Array, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(Buffer.from(bytes), { status, headers });
}

describe('sniffImageMimeType', () => {
  it('detects PNG, JPEG, GIF, WebP, BMP, and AVIF from magic bytes', () => {
    expect(sniffImageMimeType(PNG_BYTES)).toBe('image/png');
    expect(sniffImageMimeType(JPEG_BYTES)).toBe('image/jpeg');
    expect(sniffImageMimeType(GIF_BYTES)).toBe('image/gif');
    expect(sniffImageMimeType(WEBP_BYTES)).toBe('image/webp');
    expect(sniffImageMimeType(BMP_BYTES)).toBe('image/bmp');
    expect(sniffImageMimeType(AVIF_BYTES)).toBe('image/avif');
    expect(sniffImageMimeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeUndefined();
    expect(sniffImageMimeType(Buffer.from('plain text'))).toBeUndefined();
  });
});

describe('proxySafeMediaUrl', () => {
  it('rejects non-http schemes and URLs with embedded credentials', async () => {
    const fetchImpl = vi.fn<MediaProxyFetch>();
    for (const badUrl of [
      'file:///etc/passwd',
      'data:image/png;base64,iVBORw0KGgo=',
      'javascript:alert(1)',
      'ftp://cdn.example.com/image.png',
      'https://user:pass@cdn.example.com/image.png',
      'http://token@cdn.example.com/image.png',
    ]) {
      const result = await proxySafeMediaUrl(badUrl, { lookup: publicLookup, fetchImpl });
      expect(result.ok, badUrl).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects loopback, RFC1918, link-local, CGNAT, IPv6 ULA, multicast, unspecified, and IPv4-mapped literals', async () => {
    const fetchImpl = vi.fn<MediaProxyFetch>();
    for (const badUrl of [
      'http://127.0.0.1/a.png',
      'http://127.0.0.2/a.png',
      'http://localhost/a.png',
      'http://localhost./a.png',
      'http://api.localhost/a.png',
      'http://10.0.0.1/a.png',
      'http://172.16.0.1/a.png',
      'http://172.31.255.254/a.png',
      'http://192.168.1.10/a.png',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://100.64.0.1/a.png',
      'http://0.0.0.0/a.png',
      'http://224.0.0.1/a.png',
      'http://[::1]/a.png',
      'http://[::]/a.png',
      'http://[fc00::1]/a.png',
      'http://[fd12:3456:789a::1]/a.png',
      'http://[fe80::1]/a.png',
      'http://[ff02::1]/a.png',
      'http://[::ffff:127.0.0.1]/a.png',
      'http://[::ffff:10.0.0.1]/a.png',
    ]) {
      const result = await proxySafeMediaUrl(badUrl, { lookup: publicLookup, fetchImpl });
      expect(result.ok, badUrl).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects hostnames when ANY DNS-resolved IP is non-public', async () => {
    const fetchImpl = vi.fn<MediaProxyFetch>();
    const mixedLookup: MediaProxyDnsLookup = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    const result = await proxySafeMediaUrl('https://cdn.example.com/photo.png', {
      lookup: mixedLookup,
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/non-public/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('re-validates every redirect Location and blocks redirects to private IPs or too many hops', async () => {
    const fetchImpl = vi.fn<MediaProxyFetch>(async (input) => {
      const target = String(input);
      if (target === 'https://cdn.example.com/start') {
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/internal.png' } });
      }
      return binaryResponse(PNG_BYTES);
    });
    const blocked = await proxySafeMediaUrl('https://cdn.example.com/start', {
      lookup: publicLookup,
      fetchImpl,
    });
    expect(blocked.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    let hopCount = 0;
    const loopFetch = vi.fn<MediaProxyFetch>(async () => {
      hopCount += 1;
      return new Response(null, { status: 302, headers: { location: `https://cdn.example.com/hop-${hopCount}` } });
    });
    const tooMany = await proxySafeMediaUrl('https://cdn.example.com/hop-0', {
      lookup: publicLookup,
      fetchImpl: loopFetch,
    });
    expect(tooMany.ok).toBe(false);
    expect(tooMany.error).toMatch(/Too many redirects/i);
    // Initial hop + 3 redirects = 4 fetches, 4th redirect is rejected.
    expect(loopFetch).toHaveBeenCalledTimes(4);
  });

  it('sniffs PNG, JPEG, GIF, and WebP from magic bytes even when server returns application/octet-stream', async () => {
    for (const [bytes, expectedMime] of [
      [PNG_BYTES, 'image/png'],
      [JPEG_BYTES, 'image/jpeg'],
      [GIF_BYTES, 'image/gif'],
      [WEBP_BYTES, 'image/webp'],
    ] as const) {
      const fetchImpl = vi.fn<MediaProxyFetch>(async () =>
        binaryResponse(bytes, { 'content-type': 'application/octet-stream' }),
      );
      const result = await proxySafeMediaUrl('https://cdn.example.com/media?id=1', {
        lookup: publicLookup,
        fetchImpl,
      });
      expect(result).toEqual({
        ok: true,
        mimeType: expectedMime,
        byteLength: bytes.byteLength,
        dataUrl: `data:${expectedMime};base64,${Buffer.from(bytes).toString('base64')}`,
      });
    }
  });

  it('rejects SVG, HTML, and JavaScript responses both by header and by content prefix', async () => {
    const cases: readonly [Uint8Array, Record<string, string>][] = [
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), { 'content-type': 'image/svg+xml' }],
      [Buffer.from('<!DOCTYPE html><html><body>hi</body></html>'), { 'content-type': 'text/html' }],
      [Buffer.from('alert(1);'), { 'content-type': 'application/javascript' }],
      [Buffer.from('  <svg xmlns="http://www.w3.org/2000/svg"></svg>'), { 'content-type': 'application/octet-stream' }],
      [Buffer.from('<html><body>phish</body></html>'), { 'content-type': 'application/octet-stream' }],
    ];
    for (const [body, headers] of cases) {
      const fetchImpl = vi.fn<MediaProxyFetch>(async () => binaryResponse(body, headers));
      const result = await proxySafeMediaUrl('https://cdn.example.com/file', {
        kind: 'image',
        lookup: publicLookup,
        fetchImpl,
      });
      expect(result.ok).toBe(false);
    }
  });

  it('enforces max response size both from Content-Length and while streaming', async () => {
    const declaredTooLarge = vi.fn<MediaProxyFetch>(async () =>
      binaryResponse(PNG_BYTES, { 'content-length': '2048', 'content-type': 'image/png' }),
    );
    const res1 = await proxySafeMediaUrl('https://cdn.example.com/big.png', {
      maxBytes: 1024,
      lookup: publicLookup,
      fetchImpl: declaredTooLarge,
    });
    expect(res1.ok).toBe(false);
    expect(res1.error).toMatch(/maximum allowed size/i);

    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled === 1) {
          controller.enqueue(PNG_BYTES);
        } else if (chunksPulled <= 5) {
          controller.enqueue(new Uint8Array(600));
        } else {
          controller.close();
        }
      },
    });
    const streamingFetch = vi.fn<MediaProxyFetch>(async () =>
      new Response(stream, { status: 200, headers: { 'content-type': 'image/png' } }),
    );
    const res2 = await proxySafeMediaUrl('https://cdn.example.com/stream.png', {
      maxBytes: 1024,
      lookup: publicLookup,
      fetchImpl: streamingFetch,
    });
    expect(res2.ok).toBe(false);
    expect(res2.error).toMatch(/maximum allowed size/i);
    expect(chunksPulled).toBeLessThan(5);
  });

  it('retries once via refreshMediaUrl on non-2xx/network failure and SSRF-validates the refreshed URL', async () => {
    const refreshedUrl = 'https://cdn.example.com/fresh-signed.png';
    const fetchImpl = vi.fn<MediaProxyFetch>(async (input) => {
      if (String(input) === 'https://cdn.example.com/expired.png') {
        return new Response('Gone', { status: 403 });
      }
      return binaryResponse(PNG_BYTES, { 'content-type': 'application/octet-stream' });
    });
    const refreshMediaUrl = vi.fn(async () => refreshedUrl);

    const ok = await proxySafeMediaUrl('https://cdn.example.com/expired.png', {
      lookup: publicLookup,
      fetchImpl,
      refreshMediaUrl,
    });
    expect(refreshMediaUrl).toHaveBeenCalledTimes(1);
    expect(refreshMediaUrl).toHaveBeenCalledWith('https://cdn.example.com/expired.png');
    expect(ok).toEqual({
      ok: true,
      mimeType: 'image/png',
      byteLength: PNG_BYTES.byteLength,
      dataUrl: `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`,
      refreshedUrl,
    });

    // Refreshed URL pointing to a private IP must be blocked without fetching it.
    const unsafeRefreshFetch = vi.fn<MediaProxyFetch>(async () => {
      throw new Error('ECONNRESET');
    });
    const unsafeRefresh = vi.fn(async () => 'http://127.0.0.1/secret.png');
    const blockedRetry = await proxySafeMediaUrl('https://cdn.example.com/expired.png', {
      lookup: publicLookup,
      fetchImpl: unsafeRefreshFetch,
      refreshMediaUrl: unsafeRefresh,
    });
    expect(blockedRetry.ok).toBe(false);
    expect(blockedRetry.error).toMatch(/non-public/i);
    expect(unsafeRefreshFetch).toHaveBeenCalledTimes(1);

    // SSRF-blocked initial URL must NEVER invoke refreshMediaUrl.
    const neverCalled = vi.fn(async () => refreshedUrl);
    const blockedInitial = await proxySafeMediaUrl('http://127.0.0.1/secret.png', {
      lookup: publicLookup,
      fetchImpl,
      refreshMediaUrl: neverCalled,
    });
    expect(blockedInitial.ok).toBe(false);
    expect(neverCalled).not.toHaveBeenCalled();
  });

  it('falls back to fetchMedia on 401/403 or HTML login wall and skips fetchMedia for public images', async () => {
    // Public image succeeds directly -> fetchMedia is never invoked.
    const publicFetch = vi.fn<MediaProxyFetch>(async () =>
      binaryResponse(PNG_BYTES, { 'content-type': 'image/png' }),
    );
    const unusedHook = vi.fn(async () => ({ bytes: JPEG_BYTES, contentType: 'image/jpeg' }));
    const publicResult = await proxySafeMediaUrl('https://cdn.example.com/public.png', {
      lookup: publicLookup,
      fetchImpl: publicFetch,
      fetchMedia: unusedHook,
    });
    expect(publicResult.ok).toBe(true);
    expect(publicResult.mimeType).toBe('image/png');
    expect(unusedHook).not.toHaveBeenCalled();

    // HTTP 401 -> falls back to fetchMedia and sniffs magic bytes even with octet-stream contentType.
    const authRequiredFetch = vi.fn<MediaProxyFetch>(async () =>
      new Response('Unauthorized', { status: 401 }),
    );
    const authHook = vi.fn(async () => ({ bytes: JPEG_BYTES, contentType: 'application/octet-stream' }));
    const authResult = await proxySafeMediaUrl('https://private.example.com/resource/1', {
      lookup: publicLookup,
      fetchImpl: authRequiredFetch,
      fetchMedia: authHook,
    });
    expect(authHook).toHaveBeenCalledTimes(1);
    expect(authHook).toHaveBeenCalledWith('https://private.example.com/resource/1');
    expect(authResult).toEqual({
      ok: true,
      mimeType: 'image/jpeg',
      byteLength: JPEG_BYTES.byteLength,
      dataUrl: `data:image/jpeg;base64,${Buffer.from(JPEG_BYTES).toString('base64')}`,
    });

    // HTTP 403 -> falls back to fetchMedia.
    const forbiddenFetch = vi.fn<MediaProxyFetch>(async () =>
      new Response('Forbidden', { status: 403 }),
    );
    const forbiddenHook = vi.fn(async () => ({ bytes: WEBP_BYTES }));
    const forbiddenResult = await proxySafeMediaUrl('https://private.example.com/resource/2', {
      lookup: publicLookup,
      fetchImpl: forbiddenFetch,
      fetchMedia: forbiddenHook,
    });
    expect(forbiddenHook).toHaveBeenCalledTimes(1);
    expect(forbiddenResult.ok).toBe(true);
    expect(forbiddenResult.mimeType).toBe('image/webp');

    // HTTP 200 HTML login wall -> falls back to fetchMedia.
    const loginWallFetch = vi.fn<MediaProxyFetch>(async () =>
      binaryResponse(Buffer.from('<!DOCTYPE html><html><body>Sign in</body></html>'), { 'content-type': 'text/html' }),
    );
    const loginWallHook = vi.fn(async () => ({ bytes: PNG_BYTES, contentType: 'image/png' }));
    const loginWallResult = await proxySafeMediaUrl('https://private.example.com/files-pri/a.png', {
      lookup: publicLookup,
      fetchImpl: loginWallFetch,
      fetchMedia: loginWallHook,
    });
    expect(loginWallHook).toHaveBeenCalledTimes(1);
    expect(loginWallResult.ok).toBe(true);
    expect(loginWallResult.mimeType).toBe('image/png');
  });

  it('rejects SSRF URLs and SSRF redirects BEFORE calling fetchMedia', async () => {
    const fetchImpl = vi.fn<MediaProxyFetch>();
    const fetchMedia = vi.fn(async () => ({ bytes: PNG_BYTES, contentType: 'image/png' }));

    for (const badUrl of [
      'http://127.0.0.1/secret.png',
      'http://10.0.0.1/internal.png',
      'http://169.254.169.254/latest/meta-data/',
      'file:///etc/passwd',
      'https://user:pass@cdn.example.com/a.png',
    ]) {
      const result = await proxySafeMediaUrl(badUrl, {
        lookup: publicLookup,
        fetchImpl,
        fetchMedia,
      });
      expect(result.ok, badUrl).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fetchMedia).not.toHaveBeenCalled();

    // Redirect to a private IP must also refuse without invoking fetchMedia.
    const redirectFetch = vi.fn<MediaProxyFetch>(async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private.png' } }),
    );
    const redirectResult = await proxySafeMediaUrl('https://cdn.example.com/start', {
      lookup: publicLookup,
      fetchImpl: redirectFetch,
      fetchMedia,
    });
    expect(redirectResult.ok).toBe(false);
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it('enforces maxBytes cap and raster magic-byte sniffing on bytes returned by fetchMedia', async () => {
    const failFetch = vi.fn<MediaProxyFetch>(async () => new Response('Unauthorized', { status: 401 }));

    // Exceeds maxBytes
    const oversized = new Uint8Array(2048);
    oversized.set(PNG_BYTES, 0);
    const oversizedResult = await proxySafeMediaUrl('https://private.example.com/huge.png', {
      maxBytes: 1024,
      lookup: publicLookup,
      fetchImpl: failFetch,
      fetchMedia: async () => ({ bytes: oversized, contentType: 'image/png' }),
    });
    expect(oversizedResult.ok).toBe(false);
    expect(oversizedResult.error).toMatch(/maximum allowed size/i);

    // Rejects SVG, HTML, JS, and non-image payloads even when contentType claims image/png.
    for (const [payload, contentType] of [
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/png'],
      [Buffer.from('<!DOCTYPE html><html><body>login</body></html>'), 'image/png'],
      [Buffer.from('alert(1);'), 'application/javascript'],
      [Buffer.from('not an image at all'), 'image/png'],
    ] as const) {
      const res = await proxySafeMediaUrl('https://private.example.com/bad', {
        kind: 'image',
        lookup: publicLookup,
        fetchImpl: failFetch,
        fetchMedia: async () => ({ bytes: payload, contentType }),
      });
      expect(res.ok, contentType).toBe(false);
    }
  });
});
