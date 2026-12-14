import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeOutboundMediaNetwork } from '../../test-utils/outbound-media.js';
import { DiscordRestClient } from '../src/endpoint.js';
import { formatOutboundBody } from '../src/protocol.js';

describe('discord protocol audit regressions', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('encodes canonical mention segments alongside at', () => {
    const body = formatOutboundBody([
      { type: 'mention', data: { target: '123456789' } },
      { type: 'text', data: { text: ' hi ' } },
      { type: 'at', data: { id: '987654321' } },
    ]);
    expect(body.content).toBe('<@123456789> hi <@987654321>');
  });

  it('maps reply to Discord REST message_reference in JSON requests', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ id: 'msg-1' }), { status: 200 });
    });

    const client = new DiscordRestClient('bot-token', mockFetch as typeof globalThis.fetch);
    const body = formatOutboundBody([
      { type: 'reply', data: { message_id: 'orig-42' } },
      { type: 'text', data: { text: 'pong' } },
    ]);
    const result = await client.createMessage({ channelId: 'chan-1', body });

    expect(result).toEqual({ id: 'msg-1' });
    expect(calls).toHaveLength(1);
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    const sent = JSON.parse(String(calls[0]!.init?.body));
    expect(sent).toEqual({
      content: 'pong',
      message_reference: { message_id: 'orig-42', fail_if_not_exists: true },
    });
    expect(sent.reply).toBeUndefined();
  });

  it('uploads files via multipart/form-data with payload_json and fetched URLs in DiscordRestClient', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-rest-'));
    tempDirs.push(dir);
    const localFile = path.join(dir, 'note.txt');
    fs.writeFileSync(localFile, 'local-file-body');

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ id: 'msg-2' }), { status: 200 });
    });
    const fetchMedia = vi.fn(async (url: string) => ({
      bytes: Buffer.from('remote-img-bytes'),
      mimeType: 'image/png',
      url,
    }));

    const client = new DiscordRestClient('bot-token', mockFetch as typeof globalThis.fetch, fetchMedia);
    const body = formatOutboundBody([
      { type: 'reply', data: { message_id: 'orig-99' } },
      { type: 'text', data: { text: 'see attached' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png', file_name: 'a.png' } } },
      { type: 'file', data: { media: { kind: 'path', value: localFile, file_name: 'note.txt' } } },
      { type: 'file', data: { media: { kind: 'base64', value: Buffer.from('b64-data').toString('base64'), file_name: 'raw.bin' } } },
    ]);

    const result = await client.createMessage({ channelId: 'chan-2', body });
    expect(result).toEqual({ id: 'msg-2' });
    expect(fetchMedia).toHaveBeenCalledWith('https://example.com/a.png', expect.objectContaining({ source: 'discord' }));

    const init = calls[0]!.init!;
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);

    const form = init.body as FormData;
    const payloadJson = JSON.parse(String(form.get('payload_json')));
    expect(payloadJson).toEqual({
      content: 'see attached',
      message_reference: { message_id: 'orig-99', fail_if_not_exists: true },
      attachments: [
        { id: 0, filename: 'a.png' },
        { id: 1, filename: 'note.txt' },
        { id: 2, filename: 'raw.bin' },
      ],
    });

    const f0 = form.get('files[0]') as File;
    const f1 = form.get('files[1]') as File;
    const f2 = form.get('files[2]') as File;
    expect(await f0.text()).toBe('remote-img-bytes');
    expect(await f1.text()).toBe('local-file-body');
    expect(await f2.text()).toBe('b64-data');
  });

  it('degrades refused URL attachments to a notice in DiscordRestClient', async () => {
    const network = fakeOutboundMediaNetwork();
    try {
      const calls: Array<{ init?: RequestInit }> = [];
      const mockFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        calls.push({ init });
        return new Response(JSON.stringify({ id: 'msg-3' }), { status: 200 });
      });

      const client = new DiscordRestClient('bot-token', mockFetch as typeof globalThis.fetch, network.fetchMedia);
      const body = formatOutboundBody([
        { type: 'text', data: { text: 'hello' } },
        { type: 'image', data: { media: { kind: 'url', value: 'http://127.0.0.1/secret.png' } } },
      ]);

      await client.createMessage({ channelId: 'chan-3', body });
      const sent = JSON.parse(String(calls[0]!.init?.body));
      expect(sent.content).toContain('hello');
      expect(sent.content).toContain('未发送');
      expect(sent.files).toBeUndefined();
      network.expectNoPrivateConnection();
    } finally {
      network.restore();
    }
  });
});
