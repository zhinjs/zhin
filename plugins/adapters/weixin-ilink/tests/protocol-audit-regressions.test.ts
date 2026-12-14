import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { WeixinContextTokenStore } from '../src/context-store.js';
import { WeixinIlinkStateStore } from '../src/credentials.js';
import { WeixinIlinkEndpoint } from '../src/endpoint.js';
import { resolveWeixinIlinkConfig } from '../src/protocol.js';
import * as sendMediaModule from '../src/weixin-send-media.js';
import { idleIlinkTransport, idleIlinkUpdates } from './transport-fixture.js';

describe('weixin-ilink protocol audit regressions', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sends canonical markdown segments using data.content', async () => {
    const dir = makeTempDir('ilink-md-');
    const config = resolveWeixinIlinkConfig({ id: 'md-fixture', botToken: 'synthetic-token', dataDir: dir });
    const state = new WeixinIlinkStateStore(config.id, dir);
    const contextTokens = new WeixinContextTokenStore(state);
    contextTokens.set('peer-1', 'ctx-token-1');
    const sendText = vi.fn(async () => ({ messageId: 'msg-md-1' }));

    const harness = await createEndpointHarness(() => new WeixinIlinkEndpoint({
      ...idleIlinkTransport,
      id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'md-fixture'),
      config,
      state,
      contextTokens,
      resolveCredentials: async () => ({ botToken: 'synthetic-token' }),
      sendText,
    }), { capabilities: ['inbound', 'outbound'], operations: ['typing'], gateway: createTestEventGateway() });

    await harness.start();
    try {
      const id = await harness.send({
        conversation: { endpoint: { id: 'weixin-ilink\0md-fixture', adapter: 'weixin-ilink' }, kind: 'private', id: 'peer-1' },
        payload: [
          { type: 'markdown', data: { content: '# Heading\n\nBody text' } },
          { type: 'text', data: { content: ' tail' } },
        ],
      });
      expect(id).toBe('msg-md-1');
      expect(sendText).toHaveBeenCalledTimes(1);
      expect(sendText).toHaveBeenCalledWith(expect.objectContaining({
        to: 'peer-1',
        text: '# Heading\n\nBody text tail',
      }));
    } finally {
      await harness.stop();
    }
  });

  it('restarts polling and runs notifyStop again across disconnect/reconnect cycles', async () => {
    const dir = makeTempDir('ilink-reconnect-');
    const config = resolveWeixinIlinkConfig({ id: 'reconnect-fixture', botToken: 'synthetic-token', dataDir: dir });
    const state = new WeixinIlinkStateStore(config.id, dir);
    const notifyStop = vi.fn(async () => undefined);
    const getUpdates = vi.fn((options: { abortSignal?: AbortSignal }) => idleIlinkUpdates(options));

    class TestWeixinClient extends WeixinIlinkEndpoint {
      connectCycle(): Promise<void> { return this.connectTransport(); }
      openCycle(): void { this.openInput(); }
      disconnectCycle(): Promise<void> { return this.disconnectTransport(); }
    }

    const client = new TestWeixinClient({
      ...idleIlinkTransport,
      id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'reconnect-fixture'),
      config,
      state,
      resolveCredentials: async () => ({ botToken: 'synthetic-token' }),
      notifyStop,
      getUpdates,
    });

    await client.connectCycle();
    client.openCycle();
    await vi.waitFor(() => expect(getUpdates).toHaveBeenCalledTimes(1));
    await client.disconnectCycle();
    expect(notifyStop).toHaveBeenCalledTimes(1);

    // Second lifecycle: poll loop must restart and disconnect must call notifyStop again.
    await client.connectCycle();
    client.openCycle();
    await vi.waitFor(() => expect(getUpdates).toHaveBeenCalledTimes(2));
    await client.disconnectCycle();
    expect(notifyStop).toHaveBeenCalledTimes(2);
  });

  it('unlinks materialized outbound temp files after send (success and failure) while keeping caller path files', async () => {
    const dir = makeTempDir('ilink-temp-');
    const config = resolveWeixinIlinkConfig({ id: 'temp-fixture', botToken: 'synthetic-token', dataDir: dir });
    const state = new WeixinIlinkStateStore(config.id, dir);
    const contextTokens = new WeixinContextTokenStore(state);
    contextTokens.set('peer-2', 'ctx-token-2');
    const outboundDir = state.mediaDirectory('outbound');
    const seenPaths: string[] = [];

    const sendMediaSpy = vi.spyOn(sendMediaModule, 'sendWeixinMediaFile')
      .mockImplementationOnce(async ({ filePath }) => {
        seenPaths.push(filePath);
        expect(fs.existsSync(filePath)).toBe(true);
        return { messageId: 'media-1' };
      })
      .mockImplementationOnce(async ({ filePath }) => {
        seenPaths.push(filePath);
        expect(fs.existsSync(filePath)).toBe(true);
        throw new Error('upload failed');
      })
      .mockImplementationOnce(async ({ filePath }) => {
        seenPaths.push(filePath);
        return { messageId: 'media-path' };
      });

    const fetchMedia = vi.fn(async (url: string) => ({
      bytes: Buffer.from([137, 80, 78, 71]),
      mimeType: 'image/png',
      url,
    }));

    const harness = await createEndpointHarness(() => new WeixinIlinkEndpoint({
      ...idleIlinkTransport,
      id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'temp-fixture'),
      config,
      state,
      contextTokens,
      fetchMedia,
      resolveCredentials: async () => ({ botToken: 'synthetic-token' }),
    }), { capabilities: ['inbound', 'outbound'], operations: ['typing'], gateway: createTestEventGateway() });

    const conversation = {
      endpoint: { id: 'weixin-ilink\0temp-fixture', adapter: 'weixin-ilink' },
      kind: 'private' as const,
      id: 'peer-2',
    };

    await harness.start();
    try {
      // 1) base64 temp file cleaned up on success
      await harness.send({
        conversation,
        payload: [{
          type: 'image',
          data: { media: { kind: 'base64', value: Buffer.from('abc').toString('base64'), mime_type: 'image/png' } },
        }],
      });
      expect(seenPaths).toHaveLength(1);
      expect(fs.existsSync(seenPaths[0]!)).toBe(false);

      // 2) url temp file cleaned up even when upload fails
      await expect(harness.send({
        conversation,
        payload: [{
          type: 'image',
          data: { media: { kind: 'url', value: 'https://example.com/pic.png' } },
        }],
      })).rejects.toThrow('upload failed');
      expect(seenPaths).toHaveLength(2);
      expect(fs.existsSync(seenPaths[1]!)).toBe(false);

      // 3) caller-owned path file is NOT deleted
      const callerFile = path.join(dir, 'caller-owned.png');
      fs.writeFileSync(callerFile, 'keep-me');
      await harness.send({
        conversation,
        payload: [{
          type: 'image',
          data: { media: { kind: 'path', value: callerFile } },
        }],
      });
      expect(sendMediaSpy).toHaveBeenCalledTimes(3);
      expect(fs.existsSync(callerFile)).toBe(true);
      expect(fs.existsSync(outboundDir) ? fs.readdirSync(outboundDir) : []).toEqual([]);
    } finally {
      await harness.stop();
    }
  });
});
