import type { OperationSession } from 'zhin.js';
import { defineCommand } from '@zhin.js/command';
import { defineMiddleware } from '@zhin.js/middleware';
import {
  createToken, databaseHostToken, definePlugin, outboundHostToken, scheduleHostToken,
} from '@zhin.js/kernel';
import {
  createFakeMessage, createFakeInteraction, createFakePlugin, fakeResource, runCommand, runMiddleware, runHandler, createCommandContext, runPluginSetup, FakeClock,
} from '../src/index.js';

const greeterToken = createToken<{ greet(name: string): string }>('test.greeter');

const plugin = definePlugin<{ target: string }>({
  name: 'demo',
  requires: [scheduleHostToken, outboundHostToken],
  async setup({ resources, config, lifecycle }) {
    const db = resources.use(databaseHostToken);
    db.define('notes', { text: { type: 'text' } });
    await db.models.get('notes')!.insert({ text: 'hello' });
    const outbound = resources.use(outboundHostToken);
    lifecycle.add(resources.use(scheduleHostToken).register({
      id: 'ping', cron: '*/30 * * * * *',
      execute: async () => {
        await outbound.send({ adapter: 'test', endpointKey: 'bot',
          conversation: { kind: 'group', id: config.get().target }, content: 'ping' });
      },
    }));
    return () => { disposed = true; };
  },
});
let disposed = false;

describe('testing fakes', () => {
  it('fakes the layered feature view (ADR 0050 / 0055)', () => {
    let off = 'g1';
    const fake = createFakePlugin({ config: { limit: 3, name: 'x' }, feature: {
      isEnabledFor: target => typeof target === 'object' && 'conversation' in target && target.conversation?.id !== off,
      configFor: target => typeof target === 'string' && target.endsWith('group:g2') ? { limit: 9 } : undefined,
    } });
    const g1 = { conversation: { endpoint: { id: 'e' }, kind: 'group', id: 'g1' } };
    expect(fake.context.isEnabledFor(g1)).toBe(false);
    off = 'none';
    expect(fake.context.isEnabledFor(g1)).toBe(true);
    expect(fake.context.configFor('sandbox/e/group:g2')).toEqual({ limit: 9, name: 'x' });
    expect(createFakePlugin({ config: { limit: 3 } }).context.configFor('a')).toEqual({ limit: 3 });
    expect(createFakePlugin().context.isEnabledFor('a')).toBe(true);
  });
  it('runs database transactions one after another and undoes a failed one', async () => {
    const { context } = createFakePlugin();
    const db = context.resources.use(databaseHostToken);
    db.define('scores', { user: { type: 'text' }, points: { type: 'integer' } });
    await db.models.get('scores')!.insert({ user: 'a', points: 1 });
    const add = () => db.transaction(async (tx) => {
      const [row] = await tx.model('scores').select('points').where({ user: 'a' });
      await tx.model('scores').update({ points: Number(row!.points) + 1 }).where({ user: 'a' });
    });
    await Promise.all([add(), add()]);
    await expect(db.transaction(async (tx) => {
      await tx.model('scores').update({ points: 99 }).where({ user: 'a' });
      await tx.model('scores').insert({ user: 'b', points: 5 });
      throw new Error('stop');
    })).rejects.toThrow('stop');
    expect(await db.models.get('scores')!.select('user', 'points')).toEqual([{ user: 'a', points: 3 }]);
  });
  it('does not manufacture an operation Session for direct fake runners', async () => {
    const fake = createFakePlugin();
    expect(createCommandContext(fake).session).toBeUndefined();
    await runMiddleware(fake, defineMiddleware({ handle(context) {
      expect(context.session).toBeUndefined();
    } }));
    await runHandler(fake, { $feature: 'zhin.handler/1', handle() {
      expect(this.session).toBeUndefined();
    } });
    await fake.dispose();
  });

  it('reads a supplied operation hook without copying its Session in fake runners', async () => {
    const fake = createFakePlugin();
    const session: OperationSession<string> = {
      adapterName: 'test', adapter: {}, endpoint: {}, scene: { endpoint: { id: 'ep', adapter: 'test' }, kind: 'private', id: 'u' },
      message: { text: 'hello', receivedAt: 1 }, event: {}, signal: fake.signal, reply: async () => undefined,
    };
    const input = Object.assign(createFakeMessage(), { [Symbol.for('zhin.operation-session/1')]: () => session });
    expect(createCommandContext(fake, { input }).session).toBe(session);
    await runMiddleware(fake, defineMiddleware({ handle(context) {
      expect(context.session).toBe(session);
    } }), input);
    await runHandler(fake, { $feature: 'zhin.handler/1', handle(first) {
      expect(first).toBe(input);
      expect(this.session).toBe(session);
    } }, input);
    await fake.dispose();
  });

  it('runs setup on a real Scope with fake hosts, clock and outbound recording', async () => {
    disposed = false;
    const fake = await runPluginSetup(plugin, { config: { target: 'g1' } });
    expect(fake.missingRequirements(plugin)).toEqual([]);
    expect(fake.rows('notes')).toEqual([{ text: 'hello' }]);
    expect(await fake.database.models.get('notes')!.select('text').where({ text: 'hello' })).toEqual([{ text: 'hello' }]);

    await fake.clock.advance(65_000);
    expect(fake.sent.map(call => call.kind)).toEqual(['send', 'send']);
    expect(fake.sent[0]!.input).toMatchObject({ conversation: { id: 'g1' }, content: 'ping' });
    expect(fake.schedule.list()).toEqual([{ id: 'ping', cron: '*/30 * * * * *' }]);

    await fake.dispose();
    expect(disposed).toBe(true);
    expect(fake.schedule.list()).toEqual([]);
    expect(fake.signal.aborted).toBe(true);
  });

  it('exposes custom resources through the Scope and reports missing requirements', () => {
    const fake = createFakePlugin({ hosts: { schedule: false },
      resources: [fakeResource(greeterToken, { greet: (n: string) => `hi ${n}` })] });
    expect(fake.resources.use(greeterToken).greet('a')).toBe('hi a');
    expect(fake.resources.has(scheduleHostToken)).toBe(false);
    expect(fake.missingRequirements(plugin)).toEqual([scheduleHostToken]);
  });

  it('persists small-object state across facade reads and supports TTL-free update', async () => {
    const fake = createFakePlugin();
    const state = fake.database.state;
    await state.set('n', 1);
    await state.update<number>('n', current => (current ?? 0) + 1);
    expect(await fake.database.state.get('n')).toBe(2);
  });

  it('records feature registrations made through addCommand-style calls', async () => {
    const fake = createFakePlugin();
    const context = fake.context as unknown as { addCommand(name: string, def: unknown): void };
    context.addCommand('hello', { execute: () => 'x' });
    expect(fake.features).toMatchObject([{ kind: 'command', localName: 'hello' }]);
  });

  it('fails the next outbound call once', async () => {
    const fake = createFakePlugin();
    fake.outboundHost.failNext(new Error('boom'));
    await expect(fake.outbound.send({ adapter: 'a', endpointKey: 'b',
      conversation: { kind: 'private', id: 'u' }, content: 'x' })).rejects.toThrow('boom');
    await expect(fake.outbound.send({ adapter: 'a', endpointKey: 'b',
      conversation: { kind: 'private', id: 'u' }, content: 'x' })).resolves.toBe('fake-1');
  });

  it('runs a command and a middleware against the fake', async () => {
    const fake = createFakePlugin({ resources: [fakeResource(greeterToken, { greet: (n: string) => `hi ${n}` })] });
    const command = defineCommand({
      async execute(context) {
        const text = context.use(greeterToken).greet(context.sender?.name ?? '?');
        await context.input?.$reply?.(text);
        return text;
      },
    });
    const message = createFakeMessage({ sender: { id: 'u', name: 'Ann', chatRole: 'admin' } });
    expect(await runCommand(fake, command, { input: message })).toBe('hi Ann');
    expect(message.replies).toEqual(['hi Ann']);

    const gate = defineMiddleware<{ content: string }>({
      handle: (context, next) => context.input.content === 'skip' ? undefined : next(),
    });
    expect((await runMiddleware(fake, gate, { content: 'skip' })).continued).toBe(false);
    expect((await runMiddleware(fake, gate, { content: 'go' })).continued).toBe(true);
  });

  it('clock jumps do not fire jobs; trigger runs one on demand', async () => {
    const clock = new FakeClock(0);
    const fake = createFakePlugin({ clock });
    let runs = 0;
    fake.schedule.register({ id: 'j', cron: '0 * * * * *', execute: () => { runs++; } });
    clock.set(10 * 60_000);
    expect(runs).toBe(0);
    await clock.advance(3 * 60_000);
    expect(runs).toBe(3);
    await fake.scheduleHost.trigger(fake.scheduleHost.list()[0]!.id);
    expect(runs).toBe(4);
  });

  it('a job fired by advance() sees the instant it fired at, not the time advance() started from', async () => {
    const clock = new FakeClock(0);
    const fake = createFakePlugin({ clock });
    const observedTimes: number[] = [];
    fake.schedule.register({ id: 'minute', cron: '0 * * * * *', execute: () => { observedTimes.push(clock.now()); } });
    await clock.advance(3 * 60_000);
    expect(observedTimes).toEqual([60_000, 120_000, 180_000]);
    expect(clock.now()).toBe(3 * 60_000);
  });

  it('advance() ends at the target time when a job throws and skips the remaining due jobs', async () => {
    const clock = new FakeClock(0);
    const fake = createFakePlugin({ clock });
    const runs: number[] = [];
    fake.schedule.register({ id: 'boom', cron: '0 * * * * *', execute: () => { runs.push(clock.now()); if (runs.length === 2) throw new Error('job failed'); } });
    await expect(clock.advance(5 * 60_000)).rejects.toThrow('job failed');
    expect(runs).toEqual([60_000, 120_000]);
    expect(clock.now()).toBe(5 * 60_000);
    // The next advance continues from the target, so the skipped window is not replayed.
    await clock.advance(60_000);
    expect(runs).toEqual([60_000, 120_000, 360_000]);
  });

  it('supports $sendTo, $replyToPrivate, $replyToGroup, and $replyToChannel on createFakeMessage', async () => {
    const message = createFakeMessage({
      sender: { id: 'u1', name: 'Alice' },
      conversation: { kind: 'group', id: 'g1' },
    });
    await message.$sendTo({ kind: 'private', id: 'u2' }, 'direct');
    await message.$replyToPrivate('secret', true);
    await message.$replyToGroup('g2', 'group-msg');
    await message.$replyToChannel('c1', 'guild1', 'channel-msg', 'thread1');

    expect(message.replies).toEqual(['direct', 'secret', 'group-msg', 'channel-msg']);
    expect(message.sent).toEqual([
      { target: { kind: 'private', id: 'u2' }, content: 'direct' },
      { target: { kind: 'private', id: 'u1', parent: { kind: 'group', id: 'g1' } }, content: 'secret' },
      { target: { kind: 'group', id: 'g2' }, content: 'group-msg' },
      { target: { kind: 'channel', id: 'c1', parent: { kind: 'channel', id: 'guild1' }, threadId: 'thread1' }, content: 'channel-msg' },
    ]);
  });

  it('populates command params from args and default values in runCommand when params is omitted', async () => {
    const fake = createFakePlugin();
    const command = defineCommand({
      params: {
        target: { type: 'string' },
        count: { type: 'number', default: 3 },
      },
      options: {
        loud: { type: 'boolean', default: false },
      },
      execute({ params, options }) {
        return `${params.target}:${params.count}:${options.loud}`;
      },
    });

    expect(await runCommand(fake, command, { args: ['world'] })).toBe('world:3:false');
    expect(await runCommand(fake, command, { args: ['world', '7'] })).toBe('world:7:false');
  });

  it('scripts ask, confirm, select, and sequence flows with createFakeInteraction', async () => {
    const fake = createFakePlugin();
    const interaction = createFakeInteraction(['Alice', true, 'pro', 'yes']);
    const command = defineCommand({
      async execute(ctx) {
        const name = await ctx.interaction!.ask({ type: 'text', title: 'Your name?' });
        const ok = await interaction.confirm('Continue?');
        const tier = await interaction.select('Plan?', ['free', 'pro'] as const);
        const seq = await ctx.interaction!.sequence({
          title: 'Wizard',
          steps: [
            { id: 'final', type: 'text', title: 'Final answer?' },
          ],
        });
        return `${name}:${ok}:${tier}:${seq.final}`;
      },
    });

    const result = await runCommand(fake, command, { interaction });
    expect(result).toBe('Alice:true:pro:yes');
    expect(interaction.prompts.map(p => p.title)).toEqual([
      'Your name?',
      'Continue?',
      'Plan?',
      'Final answer?',
    ]);
  });

  it('supports defineMiddleware.withConfig<TConfig>()', async () => {
    const fake = createFakePlugin({ config: { prefix: '!' } });
    const mw = defineMiddleware.withConfig<{ prefix: string }>()<{ text: string }>({
      handle(ctx, next) {
        if (ctx.input.text.startsWith(ctx.config.prefix)) return next();
        return undefined;
      },
    });
    expect((await runMiddleware(fake, mw, { text: '!help' })).continued).toBe(true);
    expect((await runMiddleware(fake, mw, { text: 'help' })).continued).toBe(false);
  });

  it('aligns command prompt/confirm/choose timeout defaults, cancellation handling, and reply() delegation with runtime', async () => {
    const fake = createFakePlugin();
    const interaction = createFakeInteraction([
      () => { throw Object.assign(new Error('timeout'), { name: 'UserInteractionTimeoutError' }); },
      () => { throw Object.assign(new Error('cancelled'), { name: 'UserInteractionCancelledError' }); },
      () => { throw Object.assign(new Error('superseded'), { name: 'UserInteractionSupersededError' }); },
      () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
      'alice',
      () => { throw new Error('unexpected failure'); },
    ]);

    const cmd = defineCommand(async ({ prompt, confirm, choose }) => ({
      timedOut: await prompt('Name?'),
      cancelled: await confirm('Proceed?', { timeout: 12 }),
      superseded: await choose('Env?', ['dev', 'prod'], { timeout: 10, timeoutMs: 350 }),
      aborted: await prompt('Again?', { placeholder: 'type here' }),
      ok: await prompt('Final?'),
    }));

    expect(await runCommand(fake, cmd, { interaction })).toEqual({
      timedOut: undefined,
      cancelled: undefined,
      superseded: undefined,
      aborted: undefined,
      ok: 'alice',
    });
    expect(interaction.prompts).toEqual([
      { type: 'text', title: 'Name?', timeout: 60_000 },
      { type: 'confirm', title: 'Proceed?', timeout: 12_000 },
      { type: 'select', title: 'Env?', options: [{ label: 'dev', value: 'dev' }, { label: 'prod', value: 'prod' }], timeout: 350 },
      { type: 'text', title: 'Again?', timeout: 60_000, tip: 'type here' },
      { type: 'text', title: 'Final?', timeout: 60_000 },
    ]);

    const rethrowCmd = defineCommand(async ({ prompt }) => prompt('Throws?'));
    await expect(runCommand(fake, rethrowCmd, { interaction })).rejects.toThrow('unexpected failure');

    const replyFromCalls: Array<[string, unknown]> = [];
    const replyFallbackCalls: unknown[] = [];
    const msgWithReplyFrom = Object.assign(createFakeMessage(), {
      async $replyFrom(ownerId: string, content: unknown) {
        replyFromCalls.push([ownerId, content]);
        return 'from-owner';
      },
      async $reply(content: unknown) {
        replyFallbackCalls.push(content);
        return 'from-reply';
      },
    });
    const replyCmd = defineCommand(({ reply }) => reply('hi there'));
    expect(await runCommand(fake, replyCmd, { input: msgWithReplyFrom })).toBe('from-owner');
    expect(replyFromCalls).toEqual([[fake.id, 'hi there']]);
    expect(replyFallbackCalls).toEqual([]);

    const msgFallback = createFakeMessage();
    expect(await runCommand(fake, replyCmd, { input: msgFallback })).toBe('reply-1');
    expect(msgFallback.replies).toEqual(['hi there']);
  });
});
