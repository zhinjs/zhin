import { describe, expect, it } from 'vitest';
import {
  defineMiddleware,
  parseMiddlewareDefinition,
  type MiddlewareContext,
  type MiddlewareTarget,
} from '../src/index.js';

declare module '@zhin.js/feature-kit' {
  interface AdapterRegistry {
    'mw-shorthand-adapter': { readonly tag: string };
  }
}

describe('defineMiddleware shorthands', () => {
  it('accepts defineMiddleware(handleFn) defaulting to inbound', async () => {
    const def = defineMiddleware(async (_ctx, next) => next());
    expect(def.$feature).toBe('zhin.middleware/1');
    expect(def.target).toBe('inbound');
    expect(def.phase).toBe('before-dispatch');
    expect(def.order).toBe(0);
    expect(Object.isFrozen(def)).toBe(true);
    expect(parseMiddlewareDefinition(def)).toBe(def);

    const res = await def.handle(
      {} as MiddlewareContext,
      async () => ({ kind: 'continue' }),
    );
    expect(res).toEqual({ kind: 'continue' });
  });

  it('accepts defineMiddleware("inbound", handleFn, options?)', () => {
    const def = defineMiddleware(
      'inbound',
      async (ctx, next) => {
        // ctx.$client is typed from adapter
        void ctx.$client.tag;
        return next();
      },
      {
        adapter: 'mw-shorthand-adapter',
        phase: 'after-dispatch',
        order: 10,
        permit: ['owner'],
      },
    );
    expect(def.target).toBe('inbound');
    expect(def.phase).toBe('after-dispatch');
    expect(def.order).toBe(10);
    expect(def.adapter).toBe('mw-shorthand-adapter');
    expect(def.permit).toEqual(['owner']);
    expect(Object.isFrozen(def.permit)).toBe(true);
  });

  it('accepts defineMiddleware("outbound", handleFn, options?)', async () => {
    let called = false;
    const def = defineMiddleware(
      'outbound',
      async (_ctx, next) => {
        called = true;
        await next();
      },
      { order: -5, incremental: true },
    );
    expect(def.target).toBe('outbound');
    expect(def.phase).toBe('before-dispatch');
    expect(def.order).toBe(-5);
    expect(def.incremental).toBe(true);
    await def.handle({} as MiddlewareContext, async () => {});
    expect(called).toBe(true);
  });

  it('rejects invalid shorthand arguments', () => {
    expect(() => defineMiddleware('invalid' as never, async (_ctx, next) => next())).toThrow(
      'Invalid Middleware target: invalid',
    );
    expect(() => defineMiddleware('inbound', 'nope' as never)).toThrow(
      'Middleware handle must be a function',
    );
    expect(() => defineMiddleware('inbound', async (_ctx, next) => next(), [] as never)).toThrow(
      'Middleware options must be an object',
    );
    expect(() =>
      defineMiddleware('inbound', async (_ctx, next) => next(), { target: 'outbound' } as never),
    ).toThrow('Middleware shorthand options must not declare target or handle');
    expect(() =>
      defineMiddleware('inbound', async (_ctx, next) => next(), { handle: () => {} } as never),
    ).toThrow('Middleware shorthand options must not declare target or handle');
    expect(() =>
      defineMiddleware('outbound', async (_ctx, next) => next(), { permit: ['owner'] } as never),
    ).toThrow('Middleware permit applies to inbound middleware only');
    expect(() => defineMiddleware(null as never)).toThrow(
      'Middleware definition must be an object, function, or (target, handle, options?)',
    );
  });

  it('keeps existing object overloads and withConfig unchanged', () => {
    const inbound = defineMiddleware({
      order: 3,
      async handle(_ctx, next) {
        return next();
      },
    });
    expect(inbound.target).toBe('inbound');
    expect(inbound.order).toBe(3);

    const outbound = defineMiddleware({
      target: 'outbound',
      incremental: true,
      async handle(_ctx, next) {
        await next();
      },
    });
    expect(outbound.target).toBe('outbound');
    expect(outbound.incremental).toBe(true);

    const withCfg = defineMiddleware.withConfig<{ readonly enabled: boolean }>()({
      async handle(ctx, next) {
        if (!ctx.config.enabled) return;
        return next();
      },
    });
    expect(withCfg.target).toBe('inbound');

    const dynamicTarget: MiddlewareTarget = 'outbound';
    const shared = defineMiddleware(
      dynamicTarget,
      async (_ctx, next) => {
        await next();
      },
      { order: 2, phase: 'after-dispatch' },
    );
    expect(shared.target).toBe('outbound');
    expect(shared.order).toBe(2);
    expect(shared.phase).toBe('after-dispatch');
  });
});
