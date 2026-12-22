import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PluginScheduleHost,
  command,
  component,
  defineComponent,
  definePlugin,
  handler,
  middleware,
  recordAmbientCapability,
  rootPluginId,
  runWithPluginCollector,
  schedule,
  scheduleHostToken,
} from '../src/index.js';
import commandFeature, { commandFeatureId, isCommandIndex, type CommandIndex } from '@zhin.js/command';
import componentFeature, { componentFeatureId, type ComponentIndex } from '@zhin.js/component';
import {
  handlerFeature,
  handlerFeatureId,
  type HandlerIndex,
} from '@zhin.js/core/feature/handler';
import middlewareFeature, { middlewareFeatureId, type MiddlewareIndex } from '@zhin.js/middleware';
import scheduleFeature, { scheduleFeatureId, type ScheduleIndex } from '@zhin.js/core/feature/schedule';
import { RootRuntime, type ModuleRuntime } from '@zhin.js/runtime';
import { defineCommand } from '../src/command.js';
import { defineHandler } from '../src/handler.js';
import { defineMiddleware } from '../src/middleware.js';
import { defineSchedule } from '../src/schedule.js';
import { defineFeatureProvider, featureId, type CapabilitySlot } from '@zhin.js/kernel';

const tempDirs: string[] = [];

function createStubScheduleHost() {
  const registered: Array<{ id: string; cron: string }> = [];
  const host = new PluginScheduleHost(rootPluginId(), {
    register: (job) => {
      registered.push({ id: job.id, cron: job.cron });
      return () => {};
    },
  });
  return { host, registered };
}

function createTempProject(name: string, entry = './bot.ts'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `zhin-ambient-${name}-`)));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      type: 'module',
      dependencies: {
        '@zhin.js/command': '1.0.0',
        '@zhin.js/handler': '1.0.0',
        '@zhin.js/middleware': '1.0.0',
        '@zhin.js/component': '1.0.0',
        '@zhin.js/core': '1.0.0',
      },
      zhin: {
        protocol: 1,
        type: 'plugin',
        entry,
        features: [
          { package: '@zhin.js/command' },
          { package: '@zhin.js/handler' },
          { package: '@zhin.js/middleware' },
          { package: '@zhin.js/component' },
          { package: '@zhin.js/core', feature: 'schedule' },
        ],
        plugins: [],
      },
    }),
  );
  for (const [pkgName, entryFile] of [
    ['@zhin.js/command', './command.js'],
    ['@zhin.js/handler', './handler.js'],
    ['@zhin.js/middleware', './middleware.js'],
    ['@zhin.js/component', './component.js'],
    ['@zhin.js/core', './schedule.js'],
  ] as const) {
    const pkgDir = join(dir, 'node_modules', ...pkgName.split('/'));
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({
        name: pkgName,
        type: 'module',
        zhin: pkgName === '@zhin.js/core'
          ? { protocol: 1, type: 'feature', providers: { schedule: { entry: entryFile } } }
          : { protocol: 1, type: 'feature', entry: entryFile },
      }),
    );
  }
  return dir;
}

class DynamicModuleRuntime implements ModuleRuntime {
  constructor(
    private readonly dir: string,
    private readonly loaders: Map<string, () => unknown | Promise<unknown>>,
  ) {}

  async load<T = unknown>(source: string): Promise<T> {
    if (source.endsWith('command.js')) return { default: commandFeature } as T;
    if (source.endsWith('handler.js')) return { default: handlerFeature } as T;
    if (source.endsWith('middleware.js')) return { default: middlewareFeature } as T;
    if (source.endsWith('component.js')) return { default: componentFeature } as T;
    if (source.endsWith('schedule.js')) return { default: scheduleFeature } as T;
    const loader = this.loaders.get(source);
    if (!loader) throw new Error(`Unexpected module load: ${source}`);
    return (await loader()) as T;
  }

  async close(): Promise<void> {}
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('zero-boilerplate ambient authoring (Plan C)', () => {
  it('collects top-level command, handler, middleware, component, and schedule without definePlugin', async () => {
    const dir = createTempProject('ambient-bot');
    const entryPath = join(dir, 'bot.ts');
    const handlerEvents: unknown[] = [];

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => {
            command('hello', () => 'hi ambient', { description: 'Say hello' });
            handler('on-join', 'notice.group.increase', (ev) => {
              handlerEvents.push(ev);
            });
            middleware('audit', async (_ctx, next) => next());
            component('badge', (props: { label: string }) => `[${props.label}]`);
            schedule('morning', '0 0 9 * * *', () => {}, { description: 'Morning job' });
            return {};
          },
        ],
      ]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    try {
      const snapshot = await runtime.start();
      const commands = snapshot.projections.get(commandFeatureId) as CommandIndex;
      expect(isCommandIndex(commands)).toBe(true);
      expect(commands.list().map((c) => c.name)).toEqual(['hello']);
      expect(await commands.execute('hello')).toBe('hi ambient');

      const handlers = snapshot.projections.get(handlerFeatureId) as HandlerIndex;
      expect(handlers.list().map((h) => [h.name, h.event])).toEqual([
        ['on-join', 'notice.group.increase'],
      ]);
      await handlers.dispatch('notice.group.increase', [{ userId: 'u1' }]);
      expect(handlerEvents).toEqual([{ userId: 'u1' }]);

      const middlewares = snapshot.projections.get(middlewareFeatureId) as MiddlewareIndex;
      expect(middlewares.list().map((m) => m.name)).toEqual(['audit']);

      const components = snapshot.projections.get(componentFeatureId) as ComponentIndex;
      expect(components.list().map((c) => c.name)).toEqual(['badge']);

      const schedules = snapshot.projections.get(scheduleFeatureId) as ScheduleIndex;
      expect(schedules.$projection).toBe('zhin.schedule-index/1');
      expect(scheduleStub.registered).toEqual([
        { id: expect.stringContaining('morning'), cron: '0 0 9 * * *' },
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('discovers named exports and deduplicates when also recorded via ambient collector', async () => {
    const dir = createTempProject('named-export-bot');
    const entryPath = join(dir, 'bot.ts');

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => {
            const status = command(() => 'ok-status');
            const hello = command('hello', () => 'deduped-hello');
            const logger = middleware(async (_ctx, next) => next());
            const outMw = middleware('outbound', async (_ctx, next) => {
              await next();
            });
            const card = component((props: { title: string }) => props.title);
            const nightly = schedule('0 0 2 * * *', () => {});
            const onMsg = handler('message.receive', () => {});
            const onMsgAudit = handler('message.receive', () => {});
            return { status, hello, logger, outMw, card, nightly, onMsg, onMsgAudit, unrelated: 42 };
          },
        ],
      ]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    try {
      const snapshot = await runtime.start();
      const commands = snapshot.projections.get(commandFeatureId) as CommandIndex;
      expect(commands.list().map((c) => c.name).sort()).toEqual(['hello', 'status']);
      expect(await commands.execute('status')).toBe('ok-status');
      expect(await commands.execute('hello')).toBe('deduped-hello');

      const middlewares = snapshot.projections.get(middlewareFeatureId) as MiddlewareIndex;
      expect(middlewares.list().map((m) => [m.name, m.target])).toEqual(
        expect.arrayContaining([
          ['logger', 'inbound'],
          ['out-mw', 'outbound'],
        ]),
      );

      const components = snapshot.projections.get(componentFeatureId) as ComponentIndex;
      expect(components.list().map((c) => c.name)).toEqual(['card']);

      const schedules = snapshot.projections.get(scheduleFeatureId) as ScheduleIndex;
      expect(schedules.$projection).toBe('zhin.schedule-index/1');
      expect(scheduleStub.registered).toEqual([
        { id: expect.stringContaining('nightly'), cron: '0 0 2 * * *' },
      ]);

      const handlers = snapshot.projections.get(handlerFeatureId) as HandlerIndex;
      expect(handlers.list().map((h) => [h.name, h.event])).toEqual(
        expect.arrayContaining([
          ['on-msg', 'message.receive'],
          ['on-msg-audit', 'message.receive'],
        ]),
      );
    } finally {
      await runtime.stop();
    }
  });

  it('isolates concurrent collectors and sequential generation reloads with zero leakage', async () => {
    const [a, b] = await Promise.all([
      runWithPluginCollector(async () => {
        command('alpha-1', () => 'a1');
        await new Promise((resolve) => setTimeout(resolve, 10));
        command('alpha-2', () => 'a2');
        return 'A';
      }),
      runWithPluginCollector(async () => {
        command('beta-1', () => 'b1');
        await new Promise((resolve) => setTimeout(resolve, 5));
        command('beta-2', () => 'b2');
        return 'B';
      }),
    ]);

    expect(a.result).toBe('A');
    expect(b.result).toBe('B');
    expect(a.entries.map((e) => e.name)).toEqual(['alpha-1', 'alpha-2']);
    expect(b.entries.map((e) => e.name)).toEqual(['beta-1', 'beta-2']);
    expect(recordAmbientCapability('zhin.command', 'outside', {})).toBe(false);

    // Sequential reload isolation across generations
    const dir = createTempProject('reload-bot');
    const entryPath = join(dir, 'bot.ts');
    let generation = 1;

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => {
            if (generation === 1) {
              command('v1-only', () => 'gen1');
            } else {
              command('v2-only', () => 'gen2');
            }
            return {};
          },
        ],
      ]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    try {
      const snap1 = await runtime.start();
      const cmds1 = snap1.projections.get(commandFeatureId) as CommandIndex;
      expect(cmds1.list().map((c) => c.name)).toEqual(['v1-only']);

      generation = 2;
      const snap2 = await runtime.reload();
      const cmds2 = snap2.projections.get(commandFeatureId) as CommandIndex;
      expect(cmds2.list().map((c) => c.name)).toEqual(['v2-only']);
      expect(await cmds2.execute('v2-only')).toBe('gen2');
    } finally {
      await runtime.stop();
    }
  });

  it('supports bare-function sugar on definePlugin setup({ addCommand, addHandler, addMiddleware, addComponent, addSchedule })', async () => {
    const dir = createTempProject('setup-sugar-bot');
    const entryPath = join(dir, 'bot.ts');
    const seen: unknown[] = [];

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => ({
            default: definePlugin({
              name: 'setup-sugar-bot',
              setup({ addCommand, addHandler, addMiddleware, addComponent, addSchedule }) {
                addCommand('ping', () => 'pong');
                addCommand('greet', () => 'hello', { description: 'Greet user' });
                addHandler('join', 'notice.group.increase', (ev) => {
                  seen.push(ev);
                });
                addMiddleware('log', async (_ctx, next) => next());
                addMiddleware('out', 'outbound', async (_ctx, next) => {
                  await next();
                });
                addComponent('tag', (props: { text: string }) => `#${props.text}`);
                addSchedule('tick', '0 */5 * * * *', () => {}, { description: 'Every 5m' });
              },
            }),
          }),
        ],
      ]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    try {
      const snapshot = await runtime.start();
      const commands = snapshot.projections.get(commandFeatureId) as CommandIndex;
      expect(commands.list().map((c) => c.name).sort()).toEqual(['greet', 'ping']);
      expect(await commands.execute('ping')).toBe('pong');
      expect(await commands.execute('greet')).toBe('hello');

      const handlers = snapshot.projections.get(handlerFeatureId) as HandlerIndex;
      await handlers.dispatch('notice.group.increase', ['member-1']);
      expect(seen).toEqual(['member-1']);

      const middlewares = snapshot.projections.get(middlewareFeatureId) as MiddlewareIndex;
      expect(middlewares.list().map((m) => [m.name, m.target])).toEqual(
        expect.arrayContaining([
          ['log', 'inbound'],
          ['out', 'outbound'],
        ]),
      );

      const components = snapshot.projections.get(componentFeatureId) as ComponentIndex;
      expect(components.list().map((c) => c.name)).toEqual(['tag']);

      const schedules = snapshot.projections.get(scheduleFeatureId) as ScheduleIndex;
      expect(schedules.$projection).toBe('zhin.schedule-index/1');
      expect(scheduleStub.registered).toEqual([
        { id: expect.stringContaining('tick'), cron: '0 */5 * * * *' },
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('preserves component(name, props) ComponentCall backward compatibility', () => {
    const call = component('status-card', { title: 'my-bot' });
    expect(call).toMatchObject({
      $content: 'zhin.component-call/1',
      name: 'status-card',
      props: { title: 'my-bot' },
    });
  });

  it('keeps existing error when entry module exports neither PluginDefinition nor capabilities', async () => {
    const dir = createTempProject('empty-bot');
    const entryPath = join(dir, 'bot.ts');

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([[entryPath, () => ({ foo: 'bar' })]]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    await expect(runtime.start()).rejects.toThrow(
      'empty-bot does not default-export a Plugin definition',
    );
  });

  it('narrows params and options types on command(name, fn, opts) and addCommand(name, fn, opts)', () => {
    const def = command(
      'weather',
      ({ params, options }) => {
        const city: string = params.city;
        const days: number = options.days;
        return `${city}:${days}`;
      },
      {
        params: { city: { type: 'string', required: true } },
        options: { days: { type: 'number', default: 3 } },
      },
    );
    expect(def.params?.city.type).toBe('string');
    expect(def.options?.days.type).toBe('number');

    const plugin = definePlugin({
      name: 'typed-setup-test',
      setup({ addCommand }) {
        addCommand(
          'forecast',
          ({ params, options }) => {
            const city: string = params.city;
            const verbose: boolean | undefined = options.verbose;
            return `${city}:${String(verbose)}`;
          },
          {
            params: { city: { type: 'string', required: true } },
            options: { verbose: { type: 'boolean' } },
          },
        );
      },
    });
    expect(plugin.name).toBe('typed-setup-test');
  });

  it('registers named defineX exports alongside a default definePlugin, once per definition', async () => {
    const dir = createTempProject('unified-export-bot');
    const entryPath = join(dir, 'bot.ts');
    const seen: unknown[] = [];

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => {
            const hello = defineCommand(() => 'hi', { description: 'Say hello' });
            const shared = defineCommand(() => 'shared');
            const audit = defineMiddleware(async (_ctx, next) => next());
            const onJoin = defineHandler('notice.group.increase', (ev) => {
              seen.push(ev);
            });
            const card = defineComponent((props: { title: string }) => props.title);
            const morning = defineSchedule('0 0 9 * * *', () => {});
            return {
              default: definePlugin({
                name: 'unified-export-bot',
                setup({ addCommand }) {
                  // Registering an exported definition in setup must not register it twice.
                  addCommand('also-shared', shared);
                  addCommand('ping', () => 'pong');
                },
              }),
              hello,
              shared,
              audit,
              onJoin,
              card,
              morning,
            };
          },
        ],
      ]),
    );

    const scheduleStub = createStubScheduleHost();
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, scheduleStub.host);
      },
    });

    try {
      const snapshot = await runtime.start();
      const commands = snapshot.projections.get(commandFeatureId) as CommandIndex;
      expect(commands.list().map((c) => c.name).sort()).toEqual(['also-shared', 'hello', 'ping']);
      expect(await commands.execute('hello')).toBe('hi');
      expect(commands.list().find((c) => c.name === 'hello')?.description).toBe('Say hello');

      const handlers = snapshot.projections.get(handlerFeatureId) as HandlerIndex;
      expect(handlers.list().map((h) => [h.name, h.event])).toEqual([['on-join', 'notice.group.increase']]);
      await handlers.dispatch('notice.group.increase', ['member-1']);
      expect(seen).toEqual(['member-1']);

      const middlewares = snapshot.projections.get(middlewareFeatureId) as MiddlewareIndex;
      expect(middlewares.list().map((m) => m.name)).toEqual(['audit']);

      const components = snapshot.projections.get(componentFeatureId) as ComponentIndex;
      expect(components.list().map((c) => c.name)).toEqual(['card']);

      expect(scheduleStub.registered).toEqual([
        { id: expect.stringContaining('morning'), cron: '0 0 9 * * *' },
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('reports a named export that collides with a setup registration of a different definition', async () => {
    const dir = createTempProject('collide-export-bot');
    const entryPath = join(dir, 'bot.ts');

    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => ({
            default: definePlugin({
              name: 'collide-export-bot',
              setup({ addCommand }) {
                addCommand('hello', () => 'from setup');
              },
            }),
            hello: defineCommand(() => 'from export'),
          }),
        ],
      ]),
    );

    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, createStubScheduleHost().host);
      },
    });

    await expect(runtime.start()).rejects.toThrow(/Duplicate setup Capability.*export "hello"/u);
  });

  it('types defineCommand(execute, options) like the shorthand with a pattern', () => {
    const def = defineCommand(
      ({ params, options }) => {
        const city: string = params.city;
        const days: number = options.days;
        return `${city}:${days}`;
      },
      {
        description: 'Weather',
        params: { city: { type: 'string', required: true } },
        options: { days: { type: 'number', default: 3 } },
      },
    );
    expect(def.description).toBe('Weather');
    expect(def.params?.city.type).toBe('string');
    expect(def.alias).toBeUndefined();
    expect(() => defineCommand(() => 'x', { reply: 'y' } as never)).toThrow('must not declare execute or reply');
  });

  it('registers named exports branded for any other mounted Feature', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'zhin-ambient-widget-')));
    tempDirs.push(dir);
    const widgetFeatureId = featureId('zhin.widget');
    const widgetFeature = defineFeatureProvider<{ readonly $feature: 'zhin.widget/1'; readonly label: string }, readonly CapabilitySlot[]>({
      protocol: 1,
      id: widgetFeatureId,
      authoring: { conventions: [], validate: (value) => value as never },
      runtime: { project: (slots) => ({ value: slots }) },
    });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'widget-bot',
      type: 'module',
      dependencies: { '@zhin.js/widget': '1.0.0' },
      zhin: { protocol: 1, type: 'plugin', entry: './bot.ts', features: [{ package: '@zhin.js/widget' }], plugins: [] },
    }));
    const widgetDir = join(dir, 'node_modules', '@zhin.js', 'widget');
    mkdirSync(widgetDir, { recursive: true });
    writeFileSync(join(widgetDir, 'package.json'), JSON.stringify({
      name: '@zhin.js/widget',
      type: 'module',
      zhin: { protocol: 1, type: 'feature', entry: './widget.js' },
    }));
    const modules: ModuleRuntime = {
      async load<T>(source: string): Promise<T> {
        if (source.endsWith('widget.js')) return { default: widgetFeature } as T;
        if (source === join(dir, 'bot.ts')) {
          return {
            weatherCard: { $feature: 'zhin.widget/1', label: 'weather' },
            // Brands of Features that are not mounted stay ignored, as before.
            unrelated: { $feature: 'zhin.not-mounted/1' },
          } as T;
        }
        throw new Error(`Unexpected module load: ${source}`);
      },
      async close() {},
    };
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
    });
    try {
      const snapshot = await runtime.start();
      const slots = snapshot.projections.get(widgetFeatureId) as readonly CapabilitySlot[];
      expect(slots.map((slot) => [slot.localName, (slot.definition as { label: string }).label])).toEqual([
        ['weather-card', 'weather'],
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('registers top-level command(name, ...) next to a default definePlugin and accepts the nameless convention-file form', async () => {
    const dir = createTempProject('ambient-with-plugin-bot');
    const entryPath = join(dir, 'bot.ts');
    const modules = new DynamicModuleRuntime(
      dir,
      new Map([
        [
          entryPath,
          () => {
            const shared = command('shared', () => 'shared');
            command('hello', () => 'hi', { description: 'Say hello' });
            return {
              default: definePlugin({
                name: 'ambient-with-plugin-bot',
                setup({ addCommand }) {
                  addCommand('shared', shared);
                },
              }),
            };
          },
        ],
      ]),
    );
    const runtime = new RootRuntime({
      projectRoot: dir,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {} },
      installResources: ({ resources }) => {
        resources.provide(scheduleHostToken, createStubScheduleHost().host);
      },
    });
    try {
      const snapshot = await runtime.start();
      const commands = snapshot.projections.get(commandFeatureId) as CommandIndex;
      expect(commands.list().map((c) => c.name).sort()).toEqual(['hello', 'shared']);
      expect(commands.list().find((c) => c.name === 'hello')?.description).toBe('Say hello');
    } finally {
      await runtime.stop();
    }

    const nameless = command(({ params }) => params.city, {
      description: 'Weather',
      params: { city: { type: 'string', required: true } },
    });
    expect(nameless.description).toBe('Weather');
    expect(nameless.alias).toBeUndefined();
    const audit = middleware(async (_ctx, next) => next(), { order: 5 });
    expect(audit.order).toBe(5);
  });
});
