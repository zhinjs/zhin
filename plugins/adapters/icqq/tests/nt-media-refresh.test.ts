import { describe, it, expect, vi, beforeEach } from 'vitest';
import { endpointRefreshMediaUrl } from 'zhin.js/adapter';
import { parseNtMediaDownloadUrl, refreshIcqqNtMediaUrl, type NtRkeyClientLike } from '../src/nt-media-refresh.js';
import { createIcqqTestPorts } from './_icqq-mock.js';

vi.mock('@icqqjs/icqq', async () => import('./_icqq-mock.js'));

const { icqqFixture } = await import('./fixture.js');
const { resolveIcqqConfig } = await import('../src/protocol.js');

describe('parseNtMediaDownloadUrl', () => {
  it('parses QQNT download URLs and preserves base64 + inside fileid', () => {
    const url = 'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=EhR+abc+def==&rkey=OLD_RKEY&spec=0';
    const parsed = parseNtMediaDownloadUrl(url);
    expect(parsed).toMatchObject({
      host: 'multimedia.nt.qq.com.cn',
      pathname: '/download',
      appid: '1407',
      fileid: 'EhR+abc+def==',
      rkey: 'OLD_RKEY',
    });
  });

  it('parses gchat.qpic.cn/download URLs', () => {
    const parsed = parseNtMediaDownloadUrl('https://gchat.qpic.cn/download?appid=1406&fileid=FILE_ID_1&rkey=OLD');
    expect(parsed).toMatchObject({
      host: 'gchat.qpic.cn',
      pathname: '/download',
      appid: '1406',
      fileid: 'FILE_ID_1',
      rkey: 'OLD',
    });
  });

  it.each([
    '',
    'not-a-url',
    'https://example.com/download?appid=1407&fileid=abc&rkey=123',
    'https://multimedia.nt.qq.com.cn/other?appid=1407&fileid=abc&rkey=123',
    'https://multimedia.nt.qq.com.cn/download?appid=1407&rkey=123',
    'https://user:pass@multimedia.nt.qq.com.cn/download?appid=1407&fileid=abc',
    'ftp://multimedia.nt.qq.com.cn/download?appid=1407&fileid=abc',
  ])('rejects non-refreshable URL: %s', (url) => {
    expect(parseNtMediaDownloadUrl(url)).toBeNull();
  });
});

describe('refreshIcqqNtMediaUrl', () => {
  it('refreshes group (appid=1407) NT URL using rkey type 20 while preserving fileid + and spec', async () => {
    const refreshNTPicRkey = vi.fn(async () => ({
      10: { rkey: 'C2C_NEW_RKEY' },
      20: { rkey: 'GROUP_NEW_RKEY' },
    }));
    const client: NtRkeyClientLike = {
      isOnline: () => true,
      refreshNTPicRkey,
    };

    const refreshed = await refreshIcqqNtMediaUrl(
      client,
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=EhR+abc+123&rkey=EXPIRED&spec=0',
    );
    expect(refreshed).toBe(
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=EhR+abc+123&rkey=GROUP_NEW_RKEY&spec=0',
    );
    expect(refreshNTPicRkey).toHaveBeenCalledTimes(1);
    expect(refreshNTPicRkey).toHaveBeenCalledWith(false);
  });

  it('refreshes private (appid=1406) NT URL using rkey type 10 and normalizes &rkey= prefix', async () => {
    const refreshNTPicRkey = vi.fn(async () => ({
      10: { rkey: '&rkey=PRIVATE_FRESH' },
      20: { rkey: 'GROUP_FRESH' },
    }));
    const client: NtRkeyClientLike = {
      isOnline: () => true,
      refreshNTPicRkey,
    };

    const refreshed = await refreshIcqqNtMediaUrl(
      client,
      'http://gchat.qpic.cn/download?appid=1406&fileid=XYZ+1&rkey=OLD_PRIV',
    );
    expect(refreshed).toBe('https://gchat.qpic.cn/download?appid=1406&fileid=XYZ+1&rkey=PRIVATE_FRESH');
  });

  it('forces rkey refresh when cached rkey matches the expired URL rkey', async () => {
    const refreshNTPicRkey = vi.fn(async (force?: boolean) => (
      force
        ? { 20: { rkey: 'FORCED_FRESH_RKEY' } }
        : { 20: { rkey: 'STALE_RKEY' } }
    ));
    const client: NtRkeyClientLike = {
      isOnline: () => true,
      refreshNTPicRkey,
    };

    const refreshed = await refreshIcqqNtMediaUrl(
      client,
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=F1&rkey=STALE_RKEY&spec=0',
    );
    expect(refreshed).toBe(
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=F1&rkey=FORCED_FRESH_RKEY&spec=0',
    );
    expect(refreshNTPicRkey).toHaveBeenNthCalledWith(1, false);
    expect(refreshNTPicRkey).toHaveBeenNthCalledWith(2, true);
  });

  it('returns undefined when client is offline, URL is non-NT, rkey unchanged, or refresh throws', async () => {
    const offlineClient: NtRkeyClientLike = {
      isOnline: () => false,
      refreshNTPicRkey: vi.fn(async () => ({ 20: { rkey: 'NEW' } })),
    };
    expect(await refreshIcqqNtMediaUrl(
      offlineClient,
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=F1&rkey=OLD',
    )).toBeUndefined();
    expect(offlineClient.refreshNTPicRkey).not.toHaveBeenCalled();

    const throwingClient: NtRkeyClientLike = {
      isOnline: () => true,
      refreshNTPicRkey: vi.fn(async () => { throw new Error('network down'); }),
    };
    expect(await refreshIcqqNtMediaUrl(
      throwingClient,
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=F1&rkey=OLD',
    )).toBeUndefined();

    const unchangedClient: NtRkeyClientLike = {
      isOnline: () => true,
      refreshNTPicRkey: vi.fn(async () => ({ 20: { rkey: 'SAME' } })),
    };
    expect(await refreshIcqqNtMediaUrl(
      unchangedClient,
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=F1&rkey=SAME',
    )).toBeUndefined();

    expect(await refreshIcqqNtMediaUrl(
      unchangedClient,
      'https://cdn.example.com/image.png',
    )).toBeUndefined();
  });
});

describe('IcqqEndpoint inboundMedia.refreshMediaUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('wires inboundMedia.refreshMediaUrl on endpointSpec and refreshes through AdapterIndex when online', async () => {
    const { loginAssist, sideEvents } = createIcqqTestPorts();
    const fixture = await icqqFixture(
      {
        id: 'icqq:100001' as never,
        config: resolveIcqqConfig({ id: '100001', platform: 2 }),
        loginAssist,
      },
      undefined,
      sideEvents,
    );

    expect(endpointRefreshMediaUrl(fixture.endpoint)).toBeTypeOf('function');

    const ntUrl = 'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=AA+BB&rkey=OLD_KEY&spec=0';

    // Before start / offline -> returns undefined
    expect(await fixture.index.refreshInboundMediaUrl(fixture.canonicalId, ntUrl)).toBeUndefined();

    const mockRefresh = (fixture.endpoint as unknown as {
      refreshNTPicRkey: ReturnType<typeof vi.fn>;
    }).refreshNTPicRkey;
    mockRefresh.mockResolvedValue({ 20: { rkey: 'LIVE_RKEY' } });

    await fixture.start();
    fixture.open();

    expect(await fixture.index.refreshInboundMediaUrl(fixture.canonicalId, ntUrl)).toBe(
      'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=AA+BB&rkey=LIVE_RKEY&spec=0',
    );
    expect(
      await fixture.index.refreshInboundMediaUrl(fixture.canonicalId, 'https://example.com/photo.png'),
    ).toBeUndefined();

    // After stop -> returns undefined
    await fixture.stop();
    expect(await fixture.index.refreshInboundMediaUrl(fixture.canonicalId, ntUrl)).toBeUndefined();
  });
});
