import { describe, expect, it, vi } from 'vitest';
import { formatLiveStart, formatRoom } from '../src/format.js';
import {
  BILI_LIVE_CARD_WIDTH,
  buildLiveStartCardHtml,
  buildLiveStartSegment,
  buildRoomCardHtml,
  buildRoomSegment,
  embedCoverImage,
} from '../src/live-card.js';
import { live } from './fixtures.js';

describe('@zhin.js/plugin-bilibili visual live cards', () => {
  it('embeds valid remote cover images as data URLs and ignores empty or failed fetches', async () => {
    expect(await embedCoverImage(undefined)).toBeUndefined();
    expect(await embedCoverImage('')).toBeUndefined();

    const okFetch = vi.fn(async () => ({
      ok: true as const,
      mimeType: 'image/jpeg',
      bytes: Buffer.from('cover-bytes'),
    }));
    const dataUrl = await embedCoverImage('https://i0.hdslb.com/cover.jpg', okFetch as never);
    expect(dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from('cover-bytes').toString('base64')}`);

    const badFetch = vi.fn(async () => ({
      ok: true as const,
      mimeType: 'text/html',
      bytes: Buffer.from('<html></html>'),
    }));
    expect(await embedCoverImage('https://i0.hdslb.com/cover.jpg', badFetch as never)).toBeUndefined();

    const errFetch = vi.fn(async () => {
      throw new Error('timeout');
    });
    expect(await embedCoverImage('https://i0.hdslb.com/cover.jpg', errFetch as never)).toBeUndefined();
  });

  it('builds a live-start HTML segment with cover image and exact plain-text fallback', async () => {
    const info = live('42', 1, 1_800_000_000, {
      uname: '星瞳',
      title: '今晚杂谈歌回',
      area: '虚拟主播',
      cover: 'https://i0.hdslb.com/cover.png',
    });
    const coverDataUrl = 'data:image/png;base64,QUFB';
    const seg = await buildLiveStartSegment(info, 'zh-CN', coverDataUrl);

    expect(seg.type).toBe('html');
    expect(seg.data.width).toBe(BILI_LIVE_CARD_WIDTH);
    expect(seg.data.fileName).toBe('bili-live.png');
    expect(seg.data.text).toBe(formatLiveStart(info, 'zh-CN'));
    expect(seg.data.html).toContain(coverDataUrl);
    expect(seg.data.html).toContain('今晚杂谈歌回');
    expect(seg.data.html).toContain('星瞳');
    expect(seg.data.html).toContain('虚拟主播');

    const htmlNoCover = await buildLiveStartCardHtml(info, undefined, 'en');
    expect(htmlNoCover).toContain('LIVE');
    expect(htmlNoCover).toContain('今晚杂谈歌回');
  });

  it('builds a room status HTML segment with cover, stats and exact plain-text fallback', async () => {
    const room = {
      uid: '42',
      roomId: '10086',
      title: '深夜写代码',
      liveStatus: 1,
      area: '学习',
      online: 12345,
      url: 'https://live.bilibili.com/10086',
      cover: 'https://i0.hdslb.com/room.jpg',
    };
    const nowMs = 1_800_003_600_000;
    const liveTime = 1_800_000_000; // 60 min earlier
    const coverDataUrl = 'data:image/jpeg;base64,QkJC';
    const seg = await buildRoomSegment(room, '测试UP', liveTime, coverDataUrl, nowMs, 'zh-CN');

    expect(seg.type).toBe('html');
    expect(seg.data.width).toBe(480);
    expect(seg.data.fileName).toBe('bili-live.png');
    expect(seg.data.text).toBe(formatRoom(room, '测试UP', liveTime, nowMs, 'zh-CN'));
    expect(seg.data.html).toContain(coverDataUrl);
    expect(seg.data.html).toContain('深夜写代码');
    expect(seg.data.html).toContain('12345');
    expect(seg.data.html).toContain('学习');

    const offlineHtml = await buildRoomCardHtml(
      { ...room, liveStatus: 0, online: 0 },
      '测试UP',
      0,
      undefined,
      nowMs,
      'en',
    );
    expect(offlineHtml).toContain('Offline');
    expect(offlineHtml).toContain('10086');
  });
});
