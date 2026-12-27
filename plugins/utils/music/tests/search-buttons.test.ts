import { describe, expect, it, vi } from 'vitest';
import type { ConversationRef } from '@zhin.js/im';
import type { JSXElement } from '@zhin.js/jsx';
import searchCommand from '../commands/点歌/[keyword]/index.js';
import { MusicSearchSessions, sessionKey } from '../src/session.js';
import type { MusicInfo, MusicSource } from '../src/types.js';

interface ButtonNode {
  type: 'button';
  props: {
    label: string;
    style?: string;
    onClick: (msg: unknown) => Promise<unknown>;
  };
}

function extractButtons(reply: unknown): ButtonNode[] {
  expect(Array.isArray(reply)).toBe(true);
  const fragment = (reply as unknown[])[1] as JSXElement;
  const children = Array.isArray(fragment.props.children)
    ? fragment.props.children
    : [fragment.props.children];
  return children.filter((node): node is ButtonNode =>
    Boolean(node && typeof node === 'object' && (node as { type?: unknown }).type === 'button'));
}

const chat: ConversationRef = {
  endpoint: { adapter: 'sandbox', id: 'bot' },
  kind: 'group',
  id: 'g1',
};

function makeInput(content = '点歌 稻香', senderId = 'u1') {
  return {
    content,
    conversation: chat,
    sender: { id: senderId, name: 'Alice' },
    $reply: vi.fn(),
  };
}

function makeSongs(source: MusicSource, count: number): MusicInfo[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${source}-${i + 1}`,
    source,
    title: `Song ${i + 1}`,
    artist: 'Artist',
    url: `https://example.test/${source}/${i + 1}`,
    duration: 200 + i,
  }));
}

describe('@zhin.js/plugin-music inline play & source-switch buttons', () => {
  it('returns plain-text listing plus 1-5 play buttons and other-source switch buttons', async () => {
    const sessions = new MusicSearchSessions();
    const qqService = {
      search: vi.fn(async () => makeSongs('qq', 6)),
      getDetail: vi.fn(async (id: string) => ({
        id,
        source: 'qq' as const,
        title: `Detail ${id}`,
        artist: 'Artist',
        url: `https://music.example/${id}`,
        audio: `https://audio.example/${id}.mp3`,
        image: `https://img.example/${id}.jpg`,
        duration: 210,
      })),
    };
    const neteaseService = {
      search: vi.fn(async () => makeSongs('netease', 2)),
      getDetail: vi.fn(async (id: string) => ({
        id,
        source: 'netease' as const,
        title: `NetEase ${id}`,
        artist: 'NE Artist',
        url: `https://ne.example/${id}`,
      })),
    };
    const runtime = {
      sessions,
      services: {
        qq: qqService,
        netease: neteaseService,
        kuwo: { search: vi.fn(async () => []), getDetail: vi.fn() },
        kugou: { search: vi.fn(async () => { throw new Error('network down'); }), getDetail: vi.fn() },
      },
    };

    const input = makeInput();
    const reply = await searchCommand.execute({
      input,
      use: () => runtime,
      config: { pageSize: 6 },
      params: { keyword: '稻香' },
      locale: 'zh-CN',
      formatCommand: (path: string) => `/${path}`,
    } as never);

    expect(Array.isArray(reply)).toBe(true);
    const text = (reply as unknown[])[0] as string;
    expect(text).toContain('QQ音乐');
    expect(text).toContain('1. Song 1 - Artist');
    expect(text).toContain('回复序号播放');

    const buttons = extractButtons(reply);
    // 5 play buttons (capped at 5) + 3 source-switch buttons (excluding qq)
    expect(buttons.map((b) => b.props.label)).toEqual(['1', '2', '3', '4', '5', '网易云', '酷我', '酷狗']);
    expect(sessions.get(sessionKey(chat, 'u1'))?.source).toBe('qq');

    // Click play button "2": invokes shareMusicDetail -> buildMusicShareSegment and clears session
    const shareSeg = await buttons[1]!.props.onClick(input);
    expect(qqService.getDetail).toHaveBeenCalledWith('qq-2');
    expect(shareSeg).toMatchObject({
      type: 'share',
      data: {
        title: 'Detail qq-2',
        url: 'https://music.example/qq-2',
        audio: 'https://audio.example/qq-2.mp3',
      },
    });
    expect(sessions.get(sessionKey(chat, 'u1'))).toBeUndefined();

    // Click source-switch button "网易云": re-runs searchMusic, updates session, returns new buttons excluding netease
    const switched = await buttons[5]!.props.onClick(input);
    expect(neteaseService.search).toHaveBeenCalledWith('稻香', 6);
    expect(sessions.get(sessionKey(chat, 'u1'))?.source).toBe('netease');
    expect((switched as unknown[])[0]).toContain('网易云');
    const switchedButtons = extractButtons(switched);
    expect(switchedButtons.map((b) => b.props.label)).toEqual(['1', '2', 'QQ', '酷我', '酷狗']);

    // Click source-switch to empty source "酷我"
    const emptyReply = await buttons[6]!.props.onClick(input);
    expect(emptyReply).toContain('未找到');

    // Click source-switch to failing source "酷狗"
    const failedReply = await buttons[7]!.props.onClick(input);
    expect(failedReply).toContain('搜索失败');
  });

  it('uses English source labels when locale is en and handles detail fetch failure gracefully', async () => {
    const sessions = new MusicSearchSessions();
    const runtime = {
      sessions,
      services: {
        netease: {
          search: vi.fn(async () => makeSongs('netease', 1)),
          getDetail: vi.fn(async () => { throw new Error('expired'); }),
        },
        qq: { search: vi.fn(async () => makeSongs('qq', 1)), getDetail: vi.fn() },
        kuwo: { search: vi.fn(async () => []), getDetail: vi.fn() },
        kugou: { search: vi.fn(async () => []), getDetail: vi.fn() },
      },
    };
    const input = makeInput('music search test');
    const reply = await searchCommand.execute({
      input,
      use: () => runtime,
      config: { defaultSource: 'netease' },
      params: { keyword: 'test' },
      locale: 'en',
      formatCommand: (path: string) => `/${path}`,
    } as never);

    const buttons = extractButtons(reply);
    expect(buttons.map((b) => b.props.label)).toEqual(['1', 'QQ', 'Kuwo', 'Kugou']);

    const errText = await buttons[0]!.props.onClick(input);
    expect(String(errText)).toContain('Could not load');
    expect(sessions.get(sessionKey(chat, 'u1'))).toBeUndefined();
  });
});
