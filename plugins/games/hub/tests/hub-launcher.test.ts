import { describe, expect, it, vi } from 'vitest';
import { commandFeatureId, type CommandMessage } from 'zhin.js/command';
import { childPluginId, createCapabilitySlot, rootPluginId } from 'zhin.js';
import {
  defineGame,
  gameFeatureId,
  GameIndex,
  type GameRecordPort,
  type GameSessionProvider,
  type RuntimeRegisteredGame,
} from '../src/kit/index.js';
import gamesCommand from '../commands/games/[[action]]/index.ts';

interface ExtractedButton {
  readonly label: string;
  readonly onClick: (msg?: CommandMessage) => Promise<unknown>;
}

function extractButtons(content: unknown): ExtractedButton[] {
  const buttons: ExtractedButton[] = [];
  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'object') {
      const obj = node as { type?: unknown; props?: { label?: string; onClick?: (msg?: CommandMessage) => Promise<unknown>; children?: unknown } };
      if (obj.type === 'button' && typeof obj.props?.onClick === 'function') {
        buttons.push({ label: String(obj.props.label ?? ''), onClick: obj.props.onClick });
      }
      if (obj.props?.children) walk(obj.props.children);
    }
  };
  walk(content);
  return buttons;
}

function makeIndex(games: RuntimeRegisteredGame[]): GameIndex {
  const port: GameRecordPort = {
    record: async () => undefined,
    getUserStats: async () => [],
    getLeaderboard: async () => [],
  };
  const session = (gameId: string): GameSessionProvider => ({
    gameId,
    getActiveForUser: async () => null,
    bindAvailability: () => undefined,
  });
  return new GameIndex(games.map((game) => createCapabilitySlot({
    owner: childPluginId(rootPluginId(), game.id),
    feature: gameFeatureId,
    localName: game.id,
    source: 'test',
    origin: 'setup',
    definition: defineGame(game, port, session(game.id)),
  })));
}

const guess: RuntimeRegisteredGame = {
  id: 'guess',
  title: '猜数字',
  titleI18n: { en: 'Guess Number' },
  icon: '🔢',
  description: '1~100 七步猜中神秘数',
  descriptionI18n: { en: 'Guess the secret number in 7 tries' },
  commandPath: 'guess',
  quickStart: '开始',
  quickStartI18n: { en: 'start' },
};

const rps: RuntimeRegisteredGame = {
  id: 'rps',
  title: '猜拳',
  titleI18n: { en: 'Rock Paper Scissors' },
  icon: '✊',
  description: '石头剪刀布',
  descriptionI18n: { en: 'Classic RPS' },
  commandPath: 'rps',
};

const clickMessage: CommandMessage = {
  conversation: { endpoint: { adapter: 'sandbox', id: 'bot-1' }, kind: 'group', id: 'g-1' },
  sender: { id: 'alice', name: 'Alice' },
  content: '',
  locale: 'zh-CN',
};

describe('interactive game hub launcher', () => {
  it('returns plain text without buttons when no games are loaded', async () => {
    const games = makeIndex([]);
    const result = await gamesCommand.execute({
      locale: 'zh-CN',
      formatCommand: (path: string) => `/${path}`,
      owner: {} as never,
      generation: 1,
      config: {},
      signal: new AbortController().signal,
      use: () => { throw new Error('unused'); },
      project: (feature: unknown) => {
        if (feature === gameFeatureId) return games;
        return undefined;
      },
      args: [],
      params: { action: '' },
      input: clickMessage as never,
    });
    expect(typeof result).toBe('string');
    expect(extractButtons(result)).toHaveLength(0);
    expect(String(result)).toContain('暂无已加载的游戏插件');
  });

  it('includes clickable launcher buttons that dispatch the game start command when CommandIndex is available', async () => {
    const games = makeIndex([guess, rps]);
    const dispatch = vi.fn().mockResolvedValue({
      matched: true,
      status: 'executed',
      value: '🎯 猜数字已开局！请输入 1~100 的整数',
    });

    const result = await gamesCommand.execute({
      locale: 'zh-CN',
      formatCommand: (path: string) => `/${path}`,
      owner: {} as never,
      generation: 1,
      config: {},
      signal: new AbortController().signal,
      use: () => { throw new Error('unused'); },
      project: (feature: unknown) => {
        if (feature === gameFeatureId) return games;
        if (feature === commandFeatureId) return { dispatch };
        return undefined;
      },
      args: [],
      params: { action: '' },
      input: clickMessage as never,
    });

    expect(String(result)).toContain('猜数字');
    expect(String(result)).toContain('猜拳');
    const buttons = extractButtons(result);
    expect(buttons.map(b => b.label)).toEqual(['🔢 猜数字', '✊ 猜拳']);

    const reply = await buttons[0]!.onClick(clickMessage);
    expect(dispatch).toHaveBeenCalledWith({
      input: '/guess 开始',
      source: { ...clickMessage, content: '/guess 开始' },
    });
    expect(reply).toBe('🎯 猜数字已开局！请输入 1~100 的整数');
  });

  it('falls back to localized quick-start prompt when CommandIndex is unavailable', async () => {
    const games = makeIndex([guess]);
    const result = await gamesCommand.execute({
      locale: 'en',
      formatCommand: (path: string) => `/${path}`,
      owner: {} as never,
      generation: 1,
      config: {},
      signal: new AbortController().signal,
      use: () => { throw new Error('unused'); },
      project: (feature: unknown) => {
        if (feature === gameFeatureId) return games;
        throw new Error('unexpected feature');
      },
      args: [],
      params: { action: '' },
      input: { ...clickMessage, locale: 'en' } as never,
    });

    const buttons = extractButtons(result);
    expect(buttons.map(b => b.label)).toEqual(['🔢 Guess Number']);
    const reply = await buttons[0]!.onClick({ ...clickMessage, locale: 'en' });
    expect(reply).toBe('Send "/guess start" to start Guess Number');
  });
});
