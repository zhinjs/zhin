import { describe, expect, it } from 'vitest';
import {
  defineHandler,
  parseHandlerDefinition,
  type HandlerContext,
} from '../src/index.js';

declare module '../src/index.js' {
  interface HandlerEventMap {
    'shorthand.ping': [payload: { readonly text: string; readonly count: number }];
  }
}

declare module '@zhin.js/feature-kit' {
  interface AdapterRegistry {
    'shorthand-adapter': { readonly sendPing: (text: string) => void };
  }
}

describe('defineHandler shorthands', () => {
  it('accepts defineHandler(handleFn) without explicit event', () => {
    const fn = function (this: HandlerContext, ...args: unknown[]) {
      void this;
      void args;
    };
    const def = defineHandler(fn);
    expect(def.$feature).toBe('zhin.handler/1');
    expect(def.event).toBeUndefined();
    expect(def.adapter).toBeUndefined();
    expect(def.handle).toBe(fn);
    expect(Object.isFrozen(def)).toBe(true);
    expect(parseHandlerDefinition(def)).toBe(def);
  });

  it('accepts defineHandler(event, handleFn) with typed HandlerEventMap inference', () => {
    const received: string[] = [];
    const def = defineHandler('shorthand.ping', (payload) => {
      // payload is inferred as { readonly text: string; readonly count: number }
      received.push(`${payload.text}:${payload.count}`);
    });
    expect(def.event).toBe('shorthand.ping');
    expect(def.adapter).toBeUndefined();
    def.handle.call({} as HandlerContext, { text: 'hello', count: 3 });
    expect(received).toEqual(['hello:3']);
  });

  it('accepts defineHandler(event, handleFn, options) with typed adapter client', () => {
    const seen: string[] = [];
    const def = defineHandler(
      'shorthand.ping',
      function (payload) {
        // this.$client is inferred as { readonly sendPing: (text: string) => void }
        this.$client.sendPing(payload.text);
      },
      { adapter: 'shorthand-adapter' },
    );
    expect(def.event).toBe('shorthand.ping');
    expect(def.adapter).toBe('shorthand-adapter');
    def.handle.call(
      { $client: { sendPing: (text: string) => seen.push(text) } } as unknown as HandlerContext,
      { text: 'ok', count: 1 },
    );
    expect(seen).toEqual(['ok']);
  });

  it('accepts custom string events in shorthand form', () => {
    const calls: unknown[] = [];
    const def = defineHandler('custom.event', (...args) => {
      calls.push(args);
    });
    expect(def.event).toBe('custom.event');
    def.handle.call({} as HandlerContext, 1, 'two');
    expect(calls).toEqual([[1, 'two']]);
  });

  it('rejects invalid shorthand arguments', () => {
    expect(() => defineHandler('', () => {})).toThrow('Handler event must be a non-empty string');
    expect(() => defineHandler('custom.event', 'nope' as never)).toThrow('Handler handle must be a function');
    expect(() => defineHandler('custom.event', () => {}, [] as never)).toThrow('Handler options must be an object');
    expect(() =>
      defineHandler('custom.event', () => {}, { event: 'other' } as never),
    ).toThrow('Handler shorthand options must not declare event or handle');
    expect(() =>
      defineHandler('custom.event', () => {}, { handle: () => {} } as never),
    ).toThrow('Handler shorthand options must not declare event or handle');
    expect(() => defineHandler(null as never)).toThrow(
      'Handler definition must be an object, function, or (event, handle, options?)',
    );
  });

  it('keeps existing object overload and withConfig unchanged', () => {
    const objDef = defineHandler({
      event: 'shorthand.ping',
      handle(payload) {
        expect(payload.text).toBe('legacy');
      },
    });
    expect(objDef.event).toBe('shorthand.ping');
    objDef.handle.call({} as HandlerContext, { text: 'legacy', count: 0 });

    const withCfg = defineHandler.withConfig<{ readonly prefix: string }>()({
      event: 'shorthand.ping',
      handle(payload) {
        void this.config.prefix;
        void payload.count;
      },
    });
    expect(withCfg.event).toBe('shorthand.ping');
  });
});
