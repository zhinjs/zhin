import { describe, expect, it, vi } from 'vitest';
import {
  createCapabilitySlot,
  rootPluginId,
  type CapabilitySlot,
  type PluginId,
  type RuntimeSnapshot,
} from '@zhin.js/plugin-runtime';
import type { UserInteraction, UserInteractionRequest } from '@zhin.js/im-contract';
import {
  CommandIndex,
  commandFeatureId,
  defineCommand,
  parseCommandDefinition,
  type CommandDefinition,
  type CommandMessage,
} from '../src/index.js';

function snapshotFor(
  owner: PluginId,
  slots: readonly Readonly<CapabilitySlot<CommandDefinition>>[],
): RuntimeSnapshot {
  const root = rootPluginId();
  return {
    generation: 1,
    root,
    tree: new Map([[root, {
      id: root,
      name: 'root',
      children: [],
      meta: { name: 'root' },
    }]]),
    config: new Map(),
    capabilities: new Map(slots.map((slot) => [slot.id, slot])),
    resources: new Map([[root, new Map()]]),
    projections: new Map(),
  };
}

function commandSlot(
  localName: string,
  definition: CommandDefinition,
): Readonly<CapabilitySlot<CommandDefinition>> {
  return createCapabilitySlot({
    owner: rootPluginId(),
    feature: commandFeatureId,
    localName,
    source: `/commands/${localName}/index.ts`,
    definition,
  }) as Readonly<CapabilitySlot<CommandDefinition>>;
}

function makeInteraction(
  askImpl: (request: UserInteractionRequest) => Promise<unknown>,
): UserInteraction {
  return {
    ask: vi.fn(askImpl) as unknown as UserInteraction['ask'],
    sequence: vi.fn() as unknown as UserInteraction['sequence'],
  };
}

function namedError(name: string, message = name, extra?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { name, ...extra });
}

describe('defineCommand shorthand overloads', () => {
  it('supports defineCommand(fn) for convention files', async () => {
    const def = defineCommand(async ({ prompt }) => {
      const name = await prompt('新昵称是什么？', { timeout: 30 });
      return name ? `以后叫你 ${name}` : '超时了，昵称没改';
    });

    expect(parseCommandDefinition(def)).toBe(def);

    const slot = commandSlot('改昵称', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    const interaction = makeInteraction(async () => '  小明  ');
    const result = await index.dispatch({
      input: '改昵称',
      interactionFactory: () => interaction,
    });

    expect(result).toMatchObject({ status: 'executed', value: '以后叫你 小明' });
    expect(interaction.ask).toHaveBeenCalledWith({
      type: 'text',
      title: '新昵称是什么？',
      timeout: 30_000,
    });
  });

  it('supports defineCommand(pattern, fn, options) with explicit alias and metadata', async () => {
    const def = defineCommand(
      '改昵称',
      ({ params }) => `昵称=${params.name}`,
      {
        description: '修改昵称',
        alias: ['昵称', '改昵称'],
        params: { name: { type: 'string', default: '无名' } },
      },
    );

    expect(def.description).toBe('修改昵称');
    expect(def.alias).toEqual(['改昵称', '昵称']);

    const slot = commandSlot('rename', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    await expect(index.dispatch({ input: 'rename 阿强' })).resolves.toMatchObject({ status: 'executed', value: '昵称=阿强' });
    await expect(index.dispatch({ input: '改昵称 小红' })).resolves.toMatchObject({ status: 'executed', value: '昵称=小红' });
    await expect(index.dispatch({ input: '昵称' })).resolves.toMatchObject({ status: 'executed', value: '昵称=无名' });
  });

  it('deduplicates self-alias when pattern matches the convention directory name', async () => {
    const def = defineCommand('改昵称', () => 'ok', { description: '修改昵称' });
    const slot = commandSlot('改昵称', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    await expect(index.dispatch({ input: '改昵称' })).resolves.toMatchObject({ status: 'executed', value: 'ok' });
  });

  it('validates invalid shorthand arguments', () => {
    expect(() => defineCommand('   ', () => 'x')).toThrow(/at least one token/);
    expect(() => defineCommand('改昵称', 'not-a-fn' as never)).toThrow(/execute must be a function/);
    expect(() => defineCommand('改昵称', () => 'x', { reply: 'conflict' } as never)).toThrow(/must not declare execute or reply/);
  });
});

describe('CommandContext interaction & reply shortcuts', () => {
  it('prompt() returns trimmed string, respects timeout/timeoutMs/placeholder, and catches timeout/cancel', async () => {
    const def = defineCommand(async ({ prompt }) => {
      const a = await prompt('Q1', { placeholder: '输入内容' });
      const b = await prompt('Q2', { timeout: 10, timeoutMs: 250 });
      const c = await prompt('Q3');
      const d = await prompt('Q4');
      return { a, b, c, d };
    });

    const slot = commandSlot('ask', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    let call = 0;
    const interaction = makeInteraction(async () => {
      call += 1;
      if (call === 1) return '  hello world \n';
      if (call === 2) throw namedError('UserInteractionTimeoutError', 'timed out');
      if (call === 3) throw namedError('UserInteractionCancelledError', 'cancelled', { reason: 'cancelled' });
      throw namedError('UserInteractionSupersededError', 'superseded');
    });

    const result = await index.dispatch({
      input: 'ask',
      interactionFactory: () => interaction,
    });

    expect(result).toMatchObject({
      status: 'executed',
      value: { a: 'hello world', b: undefined, c: undefined, d: undefined },
    });
    expect(interaction.ask).toHaveBeenNthCalledWith(1, {
      type: 'text',
      title: 'Q1',
      timeout: 60_000,
      tip: '输入内容',
    });
    expect(interaction.ask).toHaveBeenNthCalledWith(2, {
      type: 'text',
      title: 'Q2',
      timeout: 250,
    });
  });

  it('prompt(), confirm(), and choose() safely return undefined when no interaction host is present', async () => {
    const def = defineCommand(async ({ prompt, confirm, choose }) => ({
      p: await prompt('name?'),
      c: await confirm('sure?'),
      ch: await choose('pick', ['a', 'b']),
    }));

    const slot = commandSlot('headless', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    const result = await index.dispatch({ input: 'headless' });
    expect(result).toMatchObject({
      status: 'executed',
      value: { p: undefined, c: undefined, ch: undefined },
    });
  });

  it('confirm() returns boolean and returns undefined on timeout or cancel', async () => {
    const def = defineCommand(async ({ confirm }) => ({
      yes: await confirm('继续？', { timeout: 15 }),
      no: await confirm('删除？'),
      timedOut: await confirm('确认？'),
    }));

    const slot = commandSlot('conf', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    let call = 0;
    const interaction = makeInteraction(async () => {
      call += 1;
      if (call === 1) return true;
      if (call === 2) return false;
      throw namedError('UserInteractionTimeoutError');
    });

    const result = await index.dispatch({
      input: 'conf',
      interactionFactory: () => interaction,
    });

    expect(result).toMatchObject({
      status: 'executed',
      value: { yes: true, no: false, timedOut: undefined },
    });
    expect(interaction.ask).toHaveBeenNthCalledWith(1, {
      type: 'confirm',
      title: '继续？',
      timeout: 15_000,
    });
  });

  it('choose() normalizes string and { label, value } options and returns selected value or undefined', async () => {
    const def = defineCommand(async ({ choose }) => {
      const env = await choose('选择环境', ['staging', { label: '生产环境', value: 'prod' }] as const, { timeout: 20 });
      const cancelled = await choose('再次选择', ['a', 'b']);
      const empty = await choose('空列表', []);
      return { env, cancelled, empty };
    });

    const slot = commandSlot('pick', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    let call = 0;
    const interaction = makeInteraction(async () => {
      call += 1;
      if (call === 1) return 'prod';
      throw namedError('UserInteractionCancelledError', 'cancelled', { reason: 'cancelled' });
    });

    const result = await index.dispatch({
      input: 'pick',
      interactionFactory: () => interaction,
    });

    expect(result).toMatchObject({
      status: 'executed',
      value: { env: 'prod', cancelled: undefined, empty: undefined },
    });
    expect(interaction.ask).toHaveBeenCalledTimes(2);
    expect(interaction.ask).toHaveBeenNthCalledWith(1, {
      type: 'select',
      title: '选择环境',
      options: [
        { label: 'staging', value: 'staging' },
        { label: '生产环境', value: 'prod' },
      ],
      timeout: 20_000,
    });
  });

  it('reply() uses $replyFrom when available, falls back to $reply, and returns undefined without input', async () => {
    const def = defineCommand(async ({ reply }) => {
      const receipt = await reply('hello');
      return receipt;
    });

    const slot = commandSlot('say', def);
    const index = new CommandIndex([slot], snapshotFor(slot.owner, [slot]));

    const replyFrom = vi.fn(async () => ({ status: 'sent', via: '$replyFrom' }));
    const replyFallback = vi.fn(async () => ({ status: 'sent', via: '$reply' }));

    const withReplyFrom: CommandMessage = {
      conversation: { endpoint: { id: 'ep1', adapter: 'root/test' }, kind: 'private', id: 'u1' },
      content: 'say',
      $replyFrom: replyFrom,
      $reply: replyFallback,
    };
    const r1 = await index.dispatch({ input: 'say', source: withReplyFrom });
    expect(r1).toMatchObject({ status: 'executed', value: { status: 'sent', via: '$replyFrom' } });
    expect(replyFrom).toHaveBeenCalledWith(slot.owner, 'hello');
    expect(replyFallback).not.toHaveBeenCalled();

    const withReplyOnly: CommandMessage = {
      conversation: { endpoint: { id: 'ep1', adapter: 'root/test' }, kind: 'private', id: 'u1' },
      content: 'say',
      $reply: replyFallback,
    };
    const r2 = await index.dispatch({ input: 'say', source: withReplyOnly });
    expect(r2).toMatchObject({ status: 'executed', value: { status: 'sent', via: '$reply' } });
    expect(replyFallback).toHaveBeenCalledWith('hello');

    const r3 = await index.dispatch({ input: 'say' });
    expect(r3).toMatchObject({ status: 'executed', value: undefined });
  });
});
