import { childPluginId, createCapabilitySlot, rootPluginId, type Locale, type RuntimeSnapshot, type CapabilitySlot } from '@zhin.js/plugin-runtime';
import { CommandIndex, commandFeatureId, defineCommand, type CommandDefinition } from '../src/index.js';
import {
  allowedCommandDistance, commandNameDistance, looksLikeImplicitCommand, rankCommandSuggestions, resolveCommandSuggestionConfig,
} from '../src/command-suggestion.js';

const root = rootPluginId();
const owner = childPluginId(root, 'tools');

function slot(localName: string, definition: CommandDefinition) {
  return createCapabilitySlot({ owner, feature: commandFeatureId, localName,
    source: `/plugins/tools/commands/${localName}/index.ts`, definition });
}

function snapshot(slots: readonly CapabilitySlot<CommandDefinition>[], rootConfig: Record<string, unknown> = {}): RuntimeSnapshot {
  return {
    generation: 1, root,
    tree: new Map([
      [root, { id: root, instanceKey: 'root', packageName: 'root', packageRoot: '/p', children: [owner] }],
      [owner, { id: owner, instanceKey: 'tools', packageName: 'tools', packageRoot: '/p/tools', parent: root, children: [] }],
    ]),
    config: new Map([[root, { locale: 'zh-CN', ...rootConfig }], [owner, {}]]),
    resources: new Map([[root, new Map()], [owner, new Map()]]),
    capabilities: new Map(slots.map(entry => [entry.id, entry])), projections: new Map(),
  };
}

const slots = [
  slot('rss-list', defineCommand({ description: '列出订阅', execute: () => 'list' })),
  slot('rss-add/$url', { ...defineCommand({ params: { url: { type: 'string' } }, execute: () => 'add' }),
    $parameter: { name: 'url', type: 'string', optional: false, rest: false } }),
  slot('guess', defineCommand({ alias: ['猜数字'], execute: () => 'guess' })),
  slot('gold', defineCommand({ execute: () => 'gold' })),
  slot('weather', defineCommand({ execute: () => 'weather' })),
  slot('admin-only', defineCommand({ permit: ['owner'], execute: () => 'admin' })),
];

describe('command suggestions (#1250)', () => {
  it('measures code-point edit distance and stops early past the limit', () => {
    expect(commandNameDistance('rsslst', 'rsslist')).toBe(1);
    expect(commandNameDistance('猜数子', '猜数字')).toBe(1);
    expect(commandNameDistance('abcdef', 'uvwxyz', 1)).toBe(2);
  });

  it('keeps thresholds conservative: short names need an exact normalized match', () => {
    expect(allowedCommandDistance('gold', 1)).toBe(0);
    expect(allowedCommandDistance('guess', 1)).toBe(1);
    expect(allowedCommandDistance('猜数字', 1)).toBe(1);
    expect(allowedCommandDistance('地震', 1)).toBe(0);
    expect(allowedCommandDistance('rsspreview', 2)).toBe(2);
    expect(allowedCommandDistance('rsspreview', 1)).toBe(1);
    expect(allowedCommandDistance('rsspreview', 0)).toBe(0);
  });

  it('normalizes the root config', () => {
    expect(resolveCommandSuggestionConfig(false).enabled).toBe(false);
    expect(resolveCommandSuggestionConfig({ enabled: false }).enabled).toBe(false);
    expect(resolveCommandSuggestionConfig({ maxDistance: 9, limit: 0 })).toEqual({ enabled: true, maxDistance: 2, limit: 1 });
    expect(resolveCommandSuggestionConfig(undefined)).toEqual({ enabled: true, maxDistance: 1, limit: 3 });
  });

  it('ranks the closest names first and ignores long sentences', () => {
    const config = resolveCommandSuggestionConfig(undefined);
    const candidates = [{ value: 'rss-list', words: ['rss-list'], arity: 0 }, { value: 'rss-add', words: ['rss-add'], arity: 1 }];
    expect(rankCommandSuggestions('RSS List', candidates, config)).toEqual(['rss-list']);
    expect(rankCommandSuggestions('rss list please now', candidates, config)).toEqual([]);
    expect(rankCommandSuggestions('rss lists', candidates, config)).toEqual(['rss-list']);
    expect(rankCommandSuggestions('rss\nlist', candidates, config)).toEqual([]);
  });

  it('suggests similar commands the sender may run, with prefix and localized text', async () => {
    const index = new CommandIndex(slots, snapshot(slots));
    expect(await index.suggest('rss list', { commandPrefix: '/' })).toEqual(['/rss-list']);
    expect(await index.suggest('rss-lst')).toEqual(['rss-list']);
    expect(await index.suggest('rss ad https://example.com')).toEqual(['rss-add <url>']);
    expect(await index.suggest('gues')).toEqual(['guess']);
    expect(await index.suggest('猜数子')).toEqual(['guess']);
    expect(await index.suggest('adminonly')).toEqual([]);
    expect(await index.suggest('adminonly', { source: undefined })).toEqual([]);
    const sender = { conversation: { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'private', id: 'u' }, sender: { id: 'u' } };
    expect(await index.suggest('admin only', { source: sender })).toEqual([]);
    // Ordinary chat stays chat.
    for (const text of ['good', 'good morning', 'whether it rains', '今天天气怎么样', 'hello']) {
      expect(await index.suggest(text), text).toEqual([]);
    }
    expect(await index.suggestReply('rss list', { commandPrefix: '/' })).toBe('没有这个指令，你是不是想用：/rss-list');
    expect(await index.suggestReply('rss list', { locale: 'en' as Locale })).toBe('No such command. Did you mean: rss-list?');
    expect(await index.suggestReply('hello')).toBeUndefined();
  });

  it('suggests the commands of a namespace typed as the first word, after edit matches', () => {
    const config = resolveCommandSuggestionConfig(undefined);
    const candidates = [
      { value: 'qrcode gen', words: ['qrcode', 'gen'], arity: 2 },
      { value: 'qrcode scan', words: ['qrcode', 'scan'], arity: 1 },
      { value: 'rss-list', words: ['rss-list'], arity: 0 },
      { value: 'go', words: ['go', 'home'], arity: 0 },
    ];
    const explicit = { explicitPrefix: true };
    expect(rankCommandSuggestions('qrcode hello', candidates, config, explicit)).toEqual(['qrcode gen', 'qrcode scan']);
    expect(rankCommandSuggestions('rss foo', candidates, config, explicit)).toEqual(['rss-list']);
    expect(rankCommandSuggestions('qrcode a b c d e', candidates, config, explicit)).toEqual([]);
    // Namespaces shorter than three characters never match on their own.
    expect(rankCommandSuggestions('go there', candidates, config, explicit)).toEqual([]);
    expect(rankCommandSuggestions('qrcode hello', candidates, { ...config, enabled: false }, explicit)).toEqual([]);
    // Without an explicit command prefix there are no namespace matches at all.
    expect(rankCommandSuggestions('qrcode hello', candidates, config)).toEqual([]);
    expect(rankCommandSuggestions('rss foo', candidates, config)).toEqual([]);
  });

  it('treats unprefixed questions and sentences as chat, not near misses', () => {
    const config = resolveCommandSuggestionConfig(undefined);
    const candidates = [
      { value: 'rss-list', words: ['rss-list'], arity: 0 },
      { value: 'rss', words: ['rss'], arity: 1 },
      { value: 'qrcode gen', words: ['qrcode', 'gen'], arity: 2 },
      { value: 'process list', words: ['process', 'list'], arity: 0 },
      { value: 'ledger add', words: ['ledger', 'add'], arity: 2 },
    ];
    for (const text of ['rss 是什么', 'rss 订阅 怎么弄', 'qrcode 是什么', 'process 太慢了', 'ledger 是啥', 'rss-list?', 'rss-lst 吗',
      'rss-list 是什么意思呢']) {
      expect(rankCommandSuggestions(text, candidates, config), text).toEqual([]);
    }
    // Unprefixed: only the declared arguments may follow the name (prefixed: one more word).
    expect(rankCommandSuggestions('rss-lst extra', candidates, config)).toEqual([]);
    expect(rankCommandSuggestions('rss-lst extra', candidates, config, { explicitPrefix: true })).toEqual(['rss-list']);
    expect(rankCommandSuggestions('rss-lst', candidates, config)).toEqual(['rss-list']);
    expect(looksLikeImplicitCommand('rss list')).toBe(true);
    expect(looksLikeImplicitCommand('rss 怎么弄')).toBe(false);
    expect(looksLikeImplicitCommand('x'.repeat(40))).toBe(false);
  });

  it('lists declared subcommands instead of [action] (#1250 near-miss-suggestion-param-misleading)', async () => {
    const game = [
      slot('rps/$action', { ...defineCommand({ alias: ['玩石头剪刀布'], preferredAliasI18n: { 'zh-CN': '玩石头剪刀布' },
        params: { action: { type: 'string', default: '', suggestions: ['start', 'continue', 'quit'],
          suggestionsI18n: { 'zh-CN': ['开始', '继续', '退出'] } } }, execute: () => 'rps' }),
      $parameter: { name: 'action', type: 'string', optional: true, rest: false } }),
      slot('plaintext/$item', { ...defineCommand({ params: { item: { type: 'string', default: '' } }, execute: () => 'plain' }),
        $parameter: { name: 'item', type: 'string', optional: true, rest: false } }),
    ];
    const index = new CommandIndex(game, snapshot(game));
    expect(await index.suggest('石头剪刀布')).toEqual(['玩石头剪刀布 开始|继续|退出']);
    expect(await index.suggest('RPS', { locale: 'en' as Locale, commandPrefix: '/' })).toEqual(['/rps start|continue|quit']);
    // Without suggestions the parameter placeholder stays.
    expect(await index.suggest('plaintxt')).toEqual(['plaintext [item]']);
    expect(() => defineCommand({ params: { a: { type: 'string', suggestions: [''] } }, execute: () => '' })).toThrow(TypeError);
  });

  it('lists declared suggestions as values in --help and hides an empty default (#1250 command-help-ignores-suggestions)', async () => {
    const definition = { ...defineCommand({ alias: ['骰子对决'], preferredAliasI18n: { 'zh-CN': '骰子对决' },
      params: { action: { type: 'string', default: '', suggestions: ['start', 'continue', 'quit'],
        suggestionsI18n: { 'zh-CN': ['开始', '继续', '退出'] } } }, execute: () => 'dice' }),
    $parameter: { name: 'action', type: 'string', optional: true, rest: false } } as CommandDefinition;
    const game = [slot('dice/$action', definition)];
    const zh = String((await new CommandIndex(game, snapshot(game)).dispatch({ input: 'dice --help' })).value);
    expect(zh).toContain('action: string (建议值：开始、继续、退出)');
    expect(zh).not.toContain('默认值');
    const en = String((await new CommandIndex(game, snapshot(game, { locale: 'en' })).dispatch({ input: 'dice --help' })).value);
    expect(en).toContain('action: string (suggested: start, continue, quit)');
    expect(en).not.toContain('default');
    // A real default is still shown.
    const sized = [slot('qr', defineCommand({ options: { size: { type: 'integer', default: 300 } }, execute: () => 'qr' }))];
    expect(String((await new CommandIndex(sized, snapshot(sized)).dispatch({ input: 'qr --help' })).value)).toContain('默认值：300');
  });

  it('can be tuned or disabled by root config commandSuggestion', async () => {
    expect(await new CommandIndex(slots, snapshot(slots, { commandSuggestion: false })).suggest('rss list')).toEqual([]);
    expect(await new CommandIndex(slots, snapshot(slots, { commandSuggestion: { maxDistance: 0 } })).suggest('gues')).toEqual([]);
    expect(await new CommandIndex(slots, snapshot(slots, { commandSuggestion: { maxDistance: 0 } })).suggest('RSS-List')).toEqual(['rss-list']);
  });
});

describe('display-name near misses (#1250 dungeon-entry-unhelpful)', () => {
  const game = childPluginId(root, 'dungeon-expedition');
  const dungeon = createCapabilitySlot({ owner: game, feature: commandFeatureId, localName: 'dungeon',
    source: '/plugins/dungeon/commands/dungeon/index.ts', definition: defineCommand({ alias: ['地牢远征'], execute: () => 'dungeon' }) });
  function withGame(): RuntimeSnapshot {
    const base = snapshot([dungeon]);
    const tree = new Map(base.tree);
    tree.set(root, { ...tree.get(root)!, children: [game] });
    tree.set(game, { id: game, instanceKey: 'dungeon-expedition', packageName: 'dungeon', packageRoot: '/p/d', parent: root, children: [],
      metadata: { displayName: 'Dungeon Expedition', displayNameI18n: { 'zh-CN': '地牢远征', en: 'Dungeon Expedition' } } } as never);
    return { ...base, tree, config: new Map([...base.config, [game, {}]]) };
  }

  it('compares the message with plugin display names when no command name is close', async () => {
    const index = new CommandIndex([dungeon], withGame());
    const prefixed = { explicitPrefix: true, commandPrefix: '/' };
    expect(await index.suggest('地牢探险', prefixed)).toEqual(['/dungeon']);
    // Without a prefix a two-character half (`地牢`) is too weak a signal: it would also catch chat.
    expect(await index.suggest('地牢探险')).toEqual([]);
    expect(await index.suggest('Dungeon Expeditoin')).toEqual([]);
    expect(await index.suggest('DungeonExpeditoin')).toEqual(['dungeon']);
    // Unrelated chat and questions stay with the Agent.
    expect(await index.suggest('天气怎么样')).toEqual([]);
    expect(await index.suggest('地铁')).toEqual([]);
  });

  it('does not answer unprefixed chat that only shares the first half of a display name', async () => {
    const weather = createCapabilitySlot({ owner: game, feature: commandFeatureId, localName: 'tianqi',
      source: '/plugins/weather/commands/tianqi/index.ts', definition: defineCommand({ execute: () => 'weather' }) });
    const base = withGame();
    const tree = new Map(base.tree);
    tree.set(game, { ...tree.get(game)!, metadata: { displayName: '天气预报' } } as never);
    const index = new CommandIndex([weather], { ...base, tree, capabilities: new Map([[weather.id, weather]]) });
    for (const chat of ['天气不错', '天气', '天气真好']) expect(await index.suggest(chat)).toEqual([]);
    // One edit still counts without a prefix; the looser half-name match needs the prefix.
    expect(await index.suggest('天汽预报')).toEqual(['tianqi']);
    expect(await index.suggest('天气不错', { explicitPrefix: true, commandPrefix: '/' })).toEqual(['/tianqi']);
  });
});
