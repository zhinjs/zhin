import { describe, expect, it, vi } from 'vitest';
import { endpointFetchMedia, endpointSpec } from 'zhin.js/adapter';
import type { CapabilityId } from 'zhin.js';
import {
  createSlackInboundMediaFetcher,
  isSlackFileHost,
  parseVerifiedSlackMediaUrl,
  type SlackInboundMediaFetch,
} from '../src/inbound-media.js';
import { SlackEndpoint } from '../src/endpoint.js';
import { resolveSlackConfig } from '../src/protocol.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('Slack inbound media fetcher', () => {
  it('recognizes only verified Slack file hosts over HTTPS without credentials or custom ports', () => {
    expect(isSlackFileHost('files.slack.com')).toBe(true);
    expect(isSlackFileHost('FILES.SLACK.COM.')).toBe(true);
    expect(isSlackFileHost('files-origin.slack.com')).toBe(true);
    expect(isSlackFileHost('files.slack-files.com')).toBe(true);
    expect(isSlackFileHost('a.b.slack-files.com')).toBe(true);

    expect(isSlackFileHost('slack.com')).toBe(false);
    expect(isSlackFileHost('slack-files.com')).toBe(false);
    expect(isSlackFileHost('evilslack-files.com')).toBe(false);
    expect(isSlackFileHost('files.slack.com.evil.com')).toBe(false);
    expect(isSlackFileHost('cdn.example.com')).toBe(false);

    expect(parseVerifiedSlackMediaUrl('https://files.slack.com/files-pri/T1-F1/img.png')).toBeDefined();
    expect(parseVerifiedSlackMediaUrl('http://files.slack.com/files-pri/T1-F1/img.png')).toBeUndefined();
    expect(parseVerifiedSlackMediaUrl('https://files.slack.com:8443/files-pri/T1-F1/img.png')).toBeUndefined();
    expect(parseVerifiedSlackMediaUrl('https://user:pass@files.slack.com/files-pri/T1-F1/img.png')).toBeUndefined();
  });

  it('sends Authorization: Bearer token ONLY to verified Slack file hosts and NEVER leaks it to other hosts', async () => {
    const fetchImpl = vi.fn<SlackInboundMediaFetch>(async () =>
      new Response(Buffer.from(PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png; charset=binary' } }),
    );
    const fetcher = createSlackInboundMediaFetcher({
      getBotToken: () => 'xoxb-secret-token',
      fetchImpl,
    });

    // Non-Slack / insecure URLs must never invoke fetchImpl or receive the bot token.
    for (const untrustedUrl of [
      'https://cdn.example.com/image.png',
      'https://evil.com/files.slack.com/image.png',
      'https://files.slack.com.attacker.test/image.png',
      'https://evilslack-files.com/image.png',
      'http://files.slack.com/files-pri/T1-F1/image.png',
      'https://127.0.0.1/image.png',
    ]) {
      expect(await fetcher(untrustedUrl), untrustedUrl).toBeUndefined();
    }
    expect(fetchImpl).not.toHaveBeenCalled();

    // Verified Slack file hosts receive the Bearer token.
    const result = await fetcher('https://files.slack.com/files-pri/T1-F1/image.png');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchImpl.mock.calls[0]!;
    expect(calledUrl).toBe('https://files.slack.com/files-pri/T1-F1/image.png');
    expect(calledInit?.headers).toEqual({ Authorization: 'Bearer xoxb-secret-token' });
    expect(calledInit?.redirect).toBe('manual');
    expect(result).toEqual({
      bytes: Buffer.from(PNG_BYTES),
      contentType: 'image/png',
    });
  });

  it('blocks redirects to non-Slack hosts so botToken is never leaked on redirect', async () => {
    const fetchImpl = vi.fn<SlackInboundMediaFetch>(async (input) => {
      if (input === 'https://files.slack.com/files-pri/T1-F1/redirect-bad.png') {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example.com/steal-token' } });
      }
      if (input === 'https://files.slack.com/files-pri/T1-F1/redirect-ok.png') {
        return new Response(null, { status: 302, headers: { location: 'https://files-origin.slack.com/files-pri/T1-F1/final.png' } });
      }
      return new Response(Buffer.from(PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png' } });
    });
    const fetcher = createSlackInboundMediaFetcher({
      getBotToken: () => 'xoxb-secret-token',
      fetchImpl,
    });

    expect(await fetcher('https://files.slack.com/files-pri/T1-F1/redirect-bad.png')).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const ok = await fetcher('https://files.slack.com/files-pri/T1-F1/redirect-ok.png');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(ok?.contentType).toBe('image/png');
    expect(ok?.bytes).toEqual(Buffer.from(PNG_BYTES));
  });

  it('enforces maxBytes limit and wires fetchMedia on SlackEndpoint', async () => {
    const oversizedFetch = vi.fn<SlackInboundMediaFetch>(async () =>
      new Response(Buffer.alloc(2048), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '2048' } }),
    );
    const boundedFetcher = createSlackInboundMediaFetcher({
      getBotToken: () => 'xoxb-secret-token',
      fetchImpl: oversizedFetch,
      maxBytes: 1024,
    });
    expect(await boundedFetcher('https://files.slack.com/files-pri/T1-F1/big.png')).toBeUndefined();

    // End-to-end check on SlackEndpoint's EndpointInboundMediaPort.
    const endpointFetch = vi.fn<SlackInboundMediaFetch>(async () =>
      new Response(Buffer.from(PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png' } }),
    );
    const endpoint = new SlackEndpoint({
      id: 'adapter:slack:test' as CapabilityId,
      config: resolveSlackConfig({
        id: 'test',
        token: 'xoxb-endpoint-token',
        appToken: 'xapp-1-test',
        mode: 'socket',
      }),
      inboundMediaFetch: endpointFetch,
    });
    const specRuntime = (endpoint[endpointSpec] as unknown as Record<symbol, unknown>)[
      Symbol.for('zhin.endpoint.specification-runtime/1')
    ];
    const hook = endpointFetchMedia(specRuntime);
    expect(hook).toBeTypeOf('function');
    const fetched = await hook!('https://files.slack-files.com/T1/F1/photo.png');
    expect(fetched?.contentType).toBe('image/png');
    expect(fetched?.bytes).toEqual(Buffer.from(PNG_BYTES));
    expect(endpointFetch).toHaveBeenCalledWith(
      'https://files.slack-files.com/T1/F1/photo.png',
      expect.objectContaining({ headers: { Authorization: 'Bearer xoxb-endpoint-token' } }),
    );
  });
});
