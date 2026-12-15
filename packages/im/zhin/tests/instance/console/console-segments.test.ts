import { describe, expect, it, vi } from 'vitest';
import type { ConversationRef, Segment } from '@zhin.js/im-contract';
import { createConsoleEventHub } from '@zhin.js/host-http';
import {
  MAX_SAFE_DATA_AUDIO_CHARS,
  MAX_SAFE_DATA_IMAGE_CHARS,
  projectConsoleSegment,
  sanitizeConsoleSegments,
} from '../../../src/instance/console/console-segments.js';
import { publishMessageEvent } from '../../../src/instance/console/events.js';
import { buildInboxMessageRow } from '../../../src/instance/console/inbox.js';
import { ConsoleRpcRequestScope } from '../../../src/instance/console/rpc-context.js';
import type { ConsoleRpcComposition } from '../../../src/instance/console/rpc-composition.js';

const conversation: ConversationRef = {
  endpoint: { adapter: 'icqq', id: 'root/icqq\u0000adapter\u00008596238' },
  kind: 'group',
  id: '123456',
};

describe('console-segments sanitization', () => {
  it('allows public http(s) media and bounded raster data:image/ URLs while stripping local paths and raw base64', () => {
    const smallDataImage = 'data:image/png;base64,iVBORw0KGgo=';
    const oversizedDataImage = `data:image/png;base64,${'A'.repeat(MAX_SAFE_DATA_IMAGE_CHARS + 16)}`;
    const svgDataImage = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';

    const input: Segment[] = [
      { type: 'text', data: { text: '绑定 ABCD2345' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' }, alt: 'pic' } },
      { type: 'image', data: { media: { kind: 'url', value: smallDataImage } } },
      { type: 'image', data: { media: { kind: 'url', value: oversizedDataImage } } },
      { type: 'image', data: { media: { kind: 'url', value: svgDataImage } } },
      { type: 'image', data: { media: { kind: 'path', value: '/etc/passwd' }, alt: 'secret' } },
      { type: 'image', data: { media: { kind: 'base64', value: 'PRIVATE_BYTES' } } },
      { type: 'file', data: { media: { kind: 'path', value: '/tmp/secret/report.pdf' }, name: '/tmp/secret/report.pdf' } },
      { type: 'forward', data: {
        forward_id: 'fwd-1',
        title: '群聊记录',
        entries: [{
          actor: { id: 'u1', displayName: 'Alice' },
          timestamp: 1000,
          segments: [
            { type: 'text', data: { text: 'hello' } },
            { type: 'image', data: { media: { kind: 'path', value: '/private/a.png' } } },
            { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/nested.png' } } },
          ],
        }],
      } },
    ];

    const out = sanitizeConsoleSegments(input);
    expect(out).toEqual([
      { type: 'text', data: { text: '绑定 ***' } },
      { type: 'image', data: { alt: 'pic', media: { kind: 'url', value: 'https://cdn.example.com/a.png' } } },
      { type: 'image', data: { media: { kind: 'url', value: smallDataImage } } },
      { type: 'image', data: {} },
      { type: 'image', data: {} },
      { type: 'image', data: { alt: 'secret' } },
      { type: 'image', data: {} },
      { type: 'file', data: { name: 'report.pdf' } },
      { type: 'forward', data: {
        forward_id: 'fwd-1',
        title: '群聊记录',
        entries: [{
          actor: { id: 'u1', displayName: 'Alice' },
          timestamp: 1000,
          segments: [
            { type: 'text', data: { text: 'hello' } },
            { type: 'image', data: {} },
            { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/nested.png' } } },
          ],
        }],
      } },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/\/etc\/passwd|\/private\/|PRIVATE_BYTES|svg\+xml/u);
  });

  it('sanitizes card segments without exposing non-http URLs and preserves source', () => {
    expect(projectConsoleSegment({
      type: 'card',
      data: {
        title: 'Card',
        subtitle: 'Sub',
        source: 'News',
        url: 'file:///etc/passwd',
        image: 'https://cdn.example.com/thumb.png',
        fields: [{ label: 'Author', value: 'Alice' }],
      },
    })).toEqual({
      type: 'card',
      data: {
        title: 'Card',
        subtitle: 'Sub',
        source: 'News',
        image: 'https://cdn.example.com/thumb.png',
        fields: [{ label: 'Author', value: 'Alice' }],
      },
    });
  });

  it('preserves rich share fields and public http(s) image/audio URLs while stripping unsafe URLs', () => {
    expect(projectConsoleSegment({
      type: 'share',
      data: {
        title: 'Song Title',
        description: 'Great track',
        content: 'Lyrics preview',
        artist: 'Artist',
        platform: 'music-app',
        source: 'Music',
        url: 'https://music.example.com/song/1',
        image: 'https://cdn.example.com/cover.jpg',
        audio: 'https://cdn.example.com/track.mp3',
        extraSecret: 'drop-me',
      },
    })).toEqual({
      type: 'share',
      data: {
        title: 'Song Title',
        description: 'Great track',
        content: 'Lyrics preview',
        artist: 'Artist',
        platform: 'music-app',
        source: 'Music',
        url: 'https://music.example.com/song/1',
        image: 'https://cdn.example.com/cover.jpg',
        audio: 'https://cdn.example.com/track.mp3',
      },
    });

    expect(projectConsoleSegment({
      type: 'share',
      data: {
        title: 'Unsafe',
        url: 'https://user:pass@example.com/private',
        image: 'file:///etc/passwd',
        audio: 'javascript:alert(1)',
      },
    })).toEqual({
      type: 'share',
      data: { title: 'Unsafe' },
    });
  });

  it('preserves reply senderName and redacted, bounded summary', () => {
    const redacted = projectConsoleSegment({
      type: 'reply',
      data: {
        message_id: 'msg-42',
        senderName: '  Alice  ',
        summary: '绑定 ABCD2345',
      },
    });
    expect(redacted).toEqual({
      type: 'reply',
      data: {
        message_id: 'msg-42',
        senderName: 'Alice',
        summary: '绑定 ***',
      },
    });

    const capped = projectConsoleSegment({
      type: 'reply',
      data: {
        message_id: 'msg-43',
        senderName: 'Bob',
        summary: 'x'.repeat(250),
      },
    });
    expect((capped.data as { summary?: string }).summary).toHaveLength(200);
  });

  it('allows bounded data:audio/ URLs on audio and record segments while keeping video http(s)-only', () => {
    const smallWebm = 'data:audio/webm;codecs=opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////';
    const smallOgg = 'data:audio/ogg;base64,T2dnUwACAAAAAAAAAAA=';
    const oversizedAudio = `data:audio/mpeg;base64,${'A'.repeat(MAX_SAFE_DATA_AUDIO_CHARS + 16)}`;
    const dataVideo = 'data:video/mp4;base64,AAAA';

    expect(sanitizeConsoleSegments([
      { type: 'audio', data: { media: { kind: 'url', value: smallWebm }, duration: 3 } },
      { type: 'record', data: { media: { kind: 'url', value: smallOgg } } },
      { type: 'audio', data: { media: { kind: 'url', value: oversizedAudio } } },
      { type: 'video', data: { media: { kind: 'url', value: 'https://cdn.example.com/clip.mp4' } } },
      { type: 'video', data: { media: { kind: 'url', value: dataVideo } } },
    ])).toEqual([
      { type: 'audio', data: { duration: 3, media: { kind: 'url', value: smallWebm } } },
      { type: 'record', data: { media: { kind: 'url', value: smallOgg } } },
      { type: 'audio', data: {} },
      { type: 'video', data: { media: { kind: 'url', value: 'https://cdn.example.com/clip.mp4' } } },
      { type: 'video', data: {} },
    ]);
  });
});

describe('publishMessageEvent & buildInboxMessageRow segments delivery', () => {
  it('includes sanitized segments in message.receive SSE events for inbound and outbound messages', () => {
    const hub = createConsoleEventHub();
    publishMessageEvent(hub, {
      direction: 'inbound',
      conversation,
      sender: { id: 'u1', name: 'Alice' },
      contentPreview: '[image]',
      segments: [
        { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/in.png' } } },
        { type: 'image', data: { media: { kind: 'path', value: '/local/secret.png' } } },
      ],
      messageId: 'm-1',
      timestamp: 1001,
    });
    publishMessageEvent(hub, {
      direction: 'outbound',
      conversation,
      requester: 'plugin:root' as never,
      contentPreview: '[image]',
      segments: [
        { type: 'image', data: { media: { kind: 'url', value: 'data:image/png;base64,iVBORw0KGgo=' } } },
      ],
      messageId: 'm-2',
      timestamp: 1002,
    });

    const events = hub.history({ after: 0, limit: 10 }).items;
    expect(events).toHaveLength(2);
    expect((events[0]!.data as Record<string, unknown>).segments).toEqual([
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/in.png' } } },
      { type: 'image', data: {} },
    ]);
    expect((events[1]!.data as Record<string, unknown>).segments).toEqual([
      { type: 'image', data: { media: { kind: 'url', value: 'data:image/png;base64,iVBORw0KGgo=' } } },
    ]);
  });

  it('persists sanitized segments in unified_inbox_message raw observation', () => {
    const row = buildInboxMessageRow({
      direction: 'inbound',
      conversation,
      sender: { id: 'u1', name: 'Alice' },
      contentPreview: 'hi [image]',
      segments: [
        { type: 'text', data: { text: 'hi ' } },
        { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/pic.jpg' } } },
        { type: 'file', data: { media: { kind: 'path', value: '/var/secret.txt' }, name: 'secret.txt' } },
      ],
      messageId: 'm-3',
      timestamp: 2000,
    }, () => '8596238');

    const raw = JSON.parse(String(row.raw)) as Record<string, unknown>;
    expect(raw.$console).toBe('zhin.message-observation/1');
    expect(raw.segments).toEqual([
      { type: 'text', data: { text: 'hi ' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/pic.jpg' } } },
      { type: 'file', data: { name: 'secret.txt' } },
    ]);
    expect(String(row.raw)).not.toContain('/var/secret.txt');
  });
});

describe('ConsoleRpcRequestScope resolveEndpointForward', () => {
  function makeScope(resolveConversationReference: ReturnType<typeof vi.fn>) {
    const lease = { active: true, value: { root: 'plugin:root', resources: new Map() }, release: vi.fn() };
    const composition = {
      consoleRuntime: { listPages: () => [] },
      projectRoot: '/tmp',
      hub: createConsoleEventHub(),
      pluginLifecycleFile: '/tmp/lifecycle.json',
      pluginLifecycleStore: {},
      configuration: {
        readSource: async () => ({ source: '', revision: '1' }),
        readDocument: async () => ({}),
        replaceSource: async () => ({ revision: '1', restartRequired: false }),
        setKey: async () => ({ restartRequired: false }),
        patch: async () => ({ revision: '1', restartRequired: false }),
        removeKey: async () => ({ restartRequired: false }),
        readEnvironmentFile: async () => '',
        writeEnvironmentFile: async () => undefined,
        readSchema: async () => ({}),
        readAllSchemas: async () => ({}),
        validatePluginConfig: async () => ({ valid: true }),
        listKeys: async () => [],
      },
      snapshots: { acquire: () => lease },
      im: {
        endpoints: {
          get: (adapter: string, endpointKey: string) =>
            adapter === 'icqq' && endpointKey === '8596238'
              ? { endpoint: conversation.endpoint }
              : null,
        },
        resolveConversationReference,
      },
    } as unknown as ConsoleRpcComposition;
    return { scope: new ConsoleRpcRequestScope(composition, { authScope: 'full' }), lease };
  }

  it('resolves forward entries and sanitizes nested segments', async () => {
    const resolveRef = vi.fn(async () => ({
      status: 'resolved',
      value: [
        {
          actor: { id: '10001', displayName: 'Alice' },
          timestamp: 1700000000000,
          segments: [
            { type: 'text', data: { text: '查看图片' } },
            { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/1.png' } } },
            { type: 'image', data: { media: { kind: 'path', value: '/local/private.png' } } },
          ],
        },
      ],
    }));
    const { scope, lease } = makeScope(resolveRef);
    const result = await scope.context.resolveEndpointForward!({
      adapter: 'icqq',
      endpointKey: '8596238',
      forwardId: 'resid-abc',
      sceneType: 'group',
      sceneId: '123456',
    });
    expect(resolveRef).toHaveBeenCalledWith(
      lease,
      {
        kind: 'forward',
        conversation: { endpoint: conversation.endpoint, kind: 'group', id: '123456' },
        forwardId: 'resid-abc',
      },
      expect.objectContaining({ maxDepth: 3, maxEntries: 50 }),
    );
    expect(result).toEqual({
      forwardId: 'resid-abc',
      entries: [{
        senderId: '10001',
        senderName: 'Alice',
        timestamp: 1700000000000,
        text: '查看图片',
        segments: [
          { type: 'text', data: { text: '查看图片' } },
          { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/1.png' } } },
          { type: 'image', data: {} },
        ],
      }],
    });
    expect(lease.release).toHaveBeenCalled();
    scope.close();
  });

  it('throws a clear message when the adapter does not support forward resolution', async () => {
    const resolveRef = vi.fn(async () => ({ status: 'unsupported', code: 'unsupported' }));
    const { scope } = makeScope(resolveRef);
    await expect(scope.context.resolveEndpointForward!({
      adapter: 'icqq',
      endpointKey: '8596238',
      forwardId: 'resid-unsupported',
    })).rejects.toThrow('暂不支持展开合并转发消息');
    scope.close();
  });

  it('wires proxyEndpointMedia with SSRF rejection for private addresses', async () => {
    const { scope } = makeScope(vi.fn());
    const result = await scope.context.proxyEndpointMedia!({
      url: 'http://127.0.0.1/private.png',
      kind: 'image',
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/non-public/i);
    scope.close();
  });
});
