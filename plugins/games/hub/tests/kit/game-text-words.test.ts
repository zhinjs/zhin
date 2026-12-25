/**
 * What people in a group type at a game without its command: 「不玩了」, 「再来一局」, a bare 「1」.
 * All bundled games are set up together, because each message is offered to every one of them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DisposeStack } from '@zhin.js/kernel';
import { GameIndex, plainTextFromSendContent, type GameReply } from '../../src/kit/index.js';
import blackjack from '../../../blackjack/plugin.ts';
import diceDuel from '../../../dice-duel/plugin.ts';
import dungeon from '../../../dungeon-expedition/plugin.ts';
import guess from '../../../guess-number/plugin.ts';
import idiomChain from '../../../idiom-chain/plugin.ts';
import roulette from '../../../roulette/plugin.ts';
import rps from '../../../rps/plugin.ts';
import adventure from '../../../text-adventure/plugin.ts';
import ttt from '../../../tic-tac-toe/plugin.ts';
import riddle from '../../../word-riddle/plugin.ts';
import bjChoice from '../../../blackjack/middlewares/bj-choice/index.ts';
import dungeonChoice from '../../../dungeon-expedition/middlewares/dungeon-choice/index.ts';
import guessDigit from '../../../guess-number/middlewares/guess-digit/index.ts';
import rpsChoice from '../../../rps/middlewares/rps-choice/index.ts';
import { runBjCommand } from '../../../blackjack/src/bj-command.js';
import { runDungeonCommand } from '../../../dungeon-expedition/src/dungeon-command.js';
import { runAdvCommand } from '../../../text-adventure/src/adv-command.js';
import { runGuessCommand } from '../../../guess-number/src/guess-command.js';
import { runRpsCommand } from '../../../rps/src/rps-command.js';
import { runTttCommand } from '../../../tic-tac-toe/src/ttt-command.js';

type Handler = { handle(context: never, next: () => Promise<void>): Promise<void> | void };
const target = { endpoint: { adapter: 'test', id: 'bot' }, kind: 'group' as const, id: 'room' };

async function room() {
  const services = new Map<string, unknown>();
  const slots: unknown[] = [];
  const chain: { game: string; middleware: Handler; order: number }[] = [];
  const plugins = [blackjack, diceDuel, dungeon, guess, idiomChain, roulette, rps, adventure, ttt, riddle];
  for (const plugin of plugins) {
    await plugin.setup!({
      plugin: { id: plugin.name }, config: { get: () => ({}) }, lifecycle: new DisposeStack(), handoff: {},
      resources: { has: () => false, provide: (_token: unknown, value: unknown) => services.set(plugin.name, value) },
      addGame: (_id: string, definition: unknown) => slots.push({ owner: plugin.name, definition }),
      addMiddleware: (_id: string, middleware: Handler & { order?: number }) =>
        chain.push({ game: plugin.name, middleware, order: middleware.order ?? 0 }),
    } as never);
  }
  new GameIndex(slots as never);
  for (const [game, middleware] of [['blackjack', bjChoice], ['dungeon-expedition', dungeonChoice],
    ['guess-number', guessDigit], ['rps', rpsChoice]] as const) chain.push({ game, middleware: middleware as never, order: 0 });
  chain.sort((a, b) => a.order - b.order);

  const player = (id: string, content = '') => ({ target, conversation: target, sender: { id, name: id.toUpperCase() }, content, locale: 'zh-CN' as const });
  return {
    player,
    services: <T>(game: string) => services.get(game) as T,
    /** The replies to one chat message; `undefined`: nobody took it, it is ordinary chat. */
    async say(id: string, content: string, mentioned = false): Promise<string | undefined> {
      const replies: string[] = [];
      const input = { ...player(id, content), mentioned, $reply: async (reply: unknown) => { replies.push(plainTextFromSendContent(reply as GameReply)); return 'm'; } };
      const run = async (index: number): Promise<boolean> => {
        const entry = chain[index];
        if (!entry) return true;
        let passed = false;
        await entry.middleware.handle({ input, owner: {}, generation: 0, config: {}, use: () => services.get(entry.game) } as never,
          async () => { passed = await run(index + 1); });
        return passed;
      };
      const passed = await run(0);
      expect(replies.length).toBeLessThanOrEqual(1);
      expect(passed).toBe(replies.length === 0);
      return replies[0];
    },
  };
}

describe('game words in a group', () => {
  let r: Awaited<ReturnType<typeof room>>;
  const play = {
    rps: (id: string, action = 'start') => runRpsCommand(r.services('rps'), r.player(id) as never, action),
    guess: (id: string, action = 'start') => runGuessCommand(r.services('guess-number'), r.player(id) as never, action),
    bj: (id: string, action = 'start') => runBjCommand(r.services('blackjack'), r.player(id) as never, action),
    dungeon: (id: string, action = 'start') => runDungeonCommand(r.services('dungeon-expedition'), r.player(id) as never, action),
    ttt: (id: string, action = 'join') => runTttCommand(r.services('tic-tac-toe'), r.player(id) as never, action),
  };
  const text = async (reply: Promise<unknown>) => plainTextFromSendContent(await reply as GameReply);
  beforeEach(async () => { r = await room(); });

  it.each(['不玩了', '退出', '我不玩了！', 'quit'])('「%s」 ends the speaker’s game and is chat for everyone else', async words => {
    await play.rps('ann');
    expect(await r.say('bob', words)).toBeUndefined();
    expect(await r.say('ann', words)).toBeTruthy();
    expect(await r.say('ann', words)).toBeUndefined();
    await expect(play.guess('ann')).resolves.toBeTruthy();
  });

  it('「再来一局」 reopens the game the speaker played last, and only that one', async () => {
    await play.rps('ann');
    await r.say('ann', '不玩了');
    await new Promise(done => setTimeout(done, 5));
    await play.guess('ann');
    await r.say('ann', '不玩了');
    expect(await r.say('bob', '再来一局')).toBeUndefined();
    expect(await r.say('ann', '再来一局')).toContain('猜数字');
    expect(await r.say('ann', '再来一局')).toBeUndefined();
  });

  it('a bystander’s 「1」 joins nothing, whichever games are open', async () => {
    await play.dungeon('ann');
    await play.rps('cat');
    expect(await r.say('bob', '1')).toBeUndefined();
    expect(await r.say('bob', '加入')).toContain('BOB');
  });

  it('a dungeon member leaves alone; the leader is asked before the party ends', async () => {
    await play.dungeon('ann');
    await r.say('bob', '加入队伍');
    expect(await r.say('bob', '不玩了')).toContain('BOB 离开了远征队');
    expect(await r.say('ann', '不玩了')).toContain('确定要结束本次远征吗');
    expect(await r.say('ann', '确认结束')).toContain('本次远征由队长结束');
  });

  it('names the game in the way, and whose it is', async () => {
    await play.rps('ann');
    const own = await play.guess('ann').then(() => '', (error: Error) => error.message);
    expect(own).toContain('猜拳');
    expect(own).not.toMatch(/\brps\b|\bguess\b/);
  });

  it('a tic-tac-toe waiter who started something else is dropped, not blamed on the next player', async () => {
    await play.ttt('ann');
    await play.rps('ann');
    expect(await text(play.ttt('bob'))).not.toContain('ANN');
    expect(await text(play.ttt('cat'))).toContain('CAT');
  });

  it('reopens a dropped adventure', async () => {
    await runAdvCommand(r.services('text-adventure'), r.player('ann') as never, 'start');
    await r.say('ann', '不玩了');
    // A lone "@" mentions nobody.
    expect(await r.say('ann', '@ 再来一局', true)).toBeUndefined();
    const again = await r.say('ann', '@bot 再来一局', true);
    expect(again).toBeTruthy();
    expect(again).not.toContain('已结束');
  });

  it('counts a dungeon played as a member: 「再来一局」 neither reopens an older game nor starts a second one', async () => {
    await play.guess('ann');
    await r.say('ann', '不玩了');
    await play.dungeon('bob');
    await r.say('ann', '加入队伍');
    expect(await r.say('ann', '再来一局')).toBeUndefined();
  });

  it('two 「再来一局」 at once open one game, and 「@bob 不玩了」 is said to bob', async () => {
    await play.rps('ann');
    await r.say('ann', '不玩了');
    const replies = await Promise.all([r.say('ann', '再来一局'), r.say('ann', '再来一局')]);
    expect(replies.filter(Boolean)).toHaveLength(1);
    expect(await r.say('ann', '@bob 不玩了')).toBeUndefined();
    expect(await r.say('ann', '不玩了')).toBeTruthy();
  });

  it('「退出」 days after queueing is chat', async () => {
    await play.ttt('ann');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60_000);
    try { expect(await r.say('ann', '退出')).toBeUndefined(); } finally { vi.restoreAllMocks(); }
  });

  it('「不玩了」 also leaves the tic-tac-toe queue', async () => {
    await play.ttt('ann');
    expect(await r.say('ann', '不玩了')).toBeTruthy();
    expect(await r.say('ann', '不玩了')).toBeUndefined();
  });

  it('every card numbers its choices from 1', async () => {
    await play.bj('ann');
    for (const reply of [await play.rps('bob'), await play.dungeon('cat')]) {
      const keyboard = (reply as unknown as { type: string; data: { fallback: { map: object; numbering: string } } }[]).find(part => part.type === 'keyboard')!;
      expect(keyboard.data.fallback.numbering).toBe('own');
      expect(Object.keys(keyboard.data.fallback.map)).toEqual(['1', '2', '3', '4'].slice(0, Object.keys(keyboard.data.fallback.map).length));
    }
  });
});
