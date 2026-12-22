/**
 * Handler authoring API consumed from `zhin.js/handler`.
 * @module zhin.js/handler
 */
import type { RegisteredAdapterName } from '@zhin.js/kernel';
import type { HandlerContext } from './context.js';

const handlerBrand = 'zhin.handler/1' as const;

/**
 * Augmentable event map. Higher-level packages add the events owned by their
 * runtime so `defineHandler({ event: 'message.receive', handle(event) {} })`
 * infers the argument types automatically.
 */
export interface HandlerEventMap {
  // Augmented by higher-level packages (e.g. @zhin.js/core)
}

export interface HandlerDefinition<
  K extends string = string,
  TConfig = unknown,
> {
  /** @internal Runtime feature brand. */
  readonly $feature: typeof handlerBrand;
  /** @internal Type-only plugin configuration witness. */
  readonly $config?: TConfig;
  readonly event?: K;
  readonly adapter?: string;
  handle(this: HandlerContext, ...args: unknown[]): void | Promise<void>;
}

/**
 * Define a lifecycle event handler with event-specific argument inference.
 * When `event` is omitted, the convention loader derives it from the file path.
 *
 * @public
 */
type BoundHandlerAuthoring<K extends keyof HandlerEventMap & string, TConfig = unknown> = {
  [A in RegisteredAdapterName]: { readonly adapter: A; readonly event: K;
    handle(this: HandlerContext<TConfig, A>, ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]): void | Promise<void>;
  }
}[RegisteredAdapterName];

/**
 * Returned by `defineHandler.withConfig<Config>()`: fixes the plugin config type while
 * keeping event argument inference intact.
 *
 * @public
 */
export interface HandlerDefiner<TConfig> {
  <K extends keyof HandlerEventMap & string>(
    options: BoundHandlerAuthoring<K, TConfig>,
  ): Readonly<HandlerDefinition<K, TConfig>>;
  <K extends keyof HandlerEventMap & string>(
    options: {
      readonly event: K;
      handle(
        this: HandlerContext<TConfig>,
        ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
      ): void | Promise<void>;
    },
  ): Readonly<HandlerDefinition<K, TConfig>>;
  (
    options: {
      readonly event?: string;
      handle(this: HandlerContext<TConfig>, ...args: unknown[]): void | Promise<void>;
    },
  ): Readonly<HandlerDefinition<string, TConfig>>;
}

export function defineHandler<TConfig = unknown>(
  handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
): Readonly<HandlerDefinition<string, TConfig>>;

export function defineHandler<
  K extends keyof HandlerEventMap & string,
  TAdapter extends RegisteredAdapterName,
  TConfig = unknown,
>(
  event: K,
  handle: (
    this: HandlerContext<TConfig, TAdapter>,
    ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
  ) => void | Promise<void>,
  options: { readonly adapter: TAdapter },
): Readonly<HandlerDefinition<K, TConfig>>;

export function defineHandler<
  K extends keyof HandlerEventMap & string,
  TConfig = unknown,
>(
  event: K,
  handle: (
    this: HandlerContext<TConfig>,
    ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
  ) => void | Promise<void>,
  options?: { readonly adapter?: undefined },
): Readonly<HandlerDefinition<K, TConfig>>;

export function defineHandler<
  TAdapter extends RegisteredAdapterName,
  TConfig = unknown,
>(
  event: string,
  handle: (this: HandlerContext<TConfig, TAdapter>, ...args: unknown[]) => void | Promise<void>,
  options: { readonly adapter: TAdapter },
): Readonly<HandlerDefinition<string, TConfig>>;

export function defineHandler<TConfig = unknown>(
  event: string,
  handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
  options?: { readonly adapter?: undefined },
): Readonly<HandlerDefinition<string, TConfig>>;

export function defineHandler<K extends keyof HandlerEventMap & string, TConfig = unknown>(
  options: BoundHandlerAuthoring<K, TConfig>,
): Readonly<HandlerDefinition<K, TConfig>>;

export function defineHandler<K extends keyof HandlerEventMap & string, TConfig = unknown>(
  options: {
    readonly event: K;
    handle(
      this: HandlerContext<TConfig>,
      ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
    ): void | Promise<void>;
  },
): Readonly<HandlerDefinition<K, TConfig>>;

export function defineHandler<TConfig = unknown>(
  options: {
    readonly event?: string;
    handle(this: HandlerContext<TConfig>, ...args: unknown[]): void | Promise<void>;
  },
): Readonly<HandlerDefinition<string, TConfig>>;

export function defineHandler(
  first: unknown,
  second?: unknown,
  third?: unknown,
): Readonly<HandlerDefinition> {
  const options = normalizeDefineHandlerArgs(first, second, third);
  if (options.adapter !== undefined && (typeof options.adapter !== 'string' || !options.adapter.trim())) throw new TypeError('Handler adapter must be a non-empty string');
  if (typeof options.handle !== 'function') {
    throw new TypeError('Handler handle must be a function');
  }
  if (options.event !== undefined && typeof options.event !== 'string') {
    throw new TypeError(`Invalid Handler event: ${String(options.event)}`);
  }
  if (options.event !== undefined && options.event.length === 0) {
    throw new TypeError('Handler event must be a non-empty string');
  }
  return Object.freeze({
    $feature: handlerBrand,
    ...(options.event !== undefined ? { event: options.event } : {}),
    // The public overloads retain platform-specific arguments; the index stores an erased callable.
    handle: options.handle as HandlerDefinition['handle'],
    ...(options.adapter !== undefined ? { adapter: options.adapter } : {}),
  });
}

function normalizeDefineHandlerArgs(
  first: unknown,
  second: unknown,
  third: unknown,
): {
  readonly event?: unknown;
  readonly adapter?: unknown;
  readonly handle?: unknown;
} {
  if (typeof first === 'function') {
    return { handle: first };
  }
  if (typeof first === 'string') {
    if (typeof second !== 'function') {
      throw new TypeError('Handler handle must be a function');
    }
    if (third !== undefined && (!third || typeof third !== 'object' || Array.isArray(third))) {
      throw new TypeError('Handler options must be an object');
    }
    const opts = (third ?? {}) as {
      readonly event?: unknown;
      readonly adapter?: unknown;
      readonly handle?: unknown;
    };
    if (opts.event !== undefined || opts.handle !== undefined) {
      throw new TypeError('Handler shorthand options must not declare event or handle');
    }
    return {
      ...opts,
      event: first,
      handle: second,
    };
  }
  if (!first || typeof first !== 'object' || Array.isArray(first)) {
    throw new TypeError('Handler definition must be an object, function, or (event, handle, options?)');
  }
  return first as {
    readonly event?: unknown;
    readonly adapter?: unknown;
    readonly handle?: unknown;
  };
}

/**
 * Fix the plugin config type first, then define the handler.
 */
defineHandler.withConfig = function withConfig<TConfig = unknown>(): HandlerDefiner<TConfig> {
  return ((options: Parameters<typeof defineHandler>[0]) =>
    defineHandler(options)) as unknown as HandlerDefiner<TConfig>;
};

declare module '@zhin.js/kernel' {
  interface PluginSetupContext<TConfig = unknown> {
    addHandler<K extends string = string>(
      localName: string,
      definition: HandlerDefinition<K, TConfig>,
    ): void;
    addHandler(
      localName: string,
      handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
    ): void;
    addHandler<K extends keyof HandlerEventMap & string, TAdapter extends RegisteredAdapterName>(
      localName: string,
      event: K,
      handle: (
        this: HandlerContext<TConfig, TAdapter>,
        ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
      ) => void | Promise<void>,
      options: { readonly adapter: TAdapter },
    ): void;
    addHandler<K extends keyof HandlerEventMap & string>(
      localName: string,
      event: K,
      handle: (
        this: HandlerContext<TConfig>,
        ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
      ) => void | Promise<void>,
      options?: { readonly adapter?: undefined },
    ): void;
    addHandler<TAdapter extends RegisteredAdapterName>(
      localName: string,
      event: string,
      handle: (this: HandlerContext<TConfig, TAdapter>, ...args: unknown[]) => void | Promise<void>,
      options: { readonly adapter: TAdapter },
    ): void;
    addHandler(
      localName: string,
      event: string,
      handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
      options?: { readonly adapter?: undefined },
    ): void;
  }
}

/** @internal Runtime validation for convention-discovered modules. */
export function parseHandlerDefinition(value: unknown): HandlerDefinition {
  if (!value || typeof value !== 'object') throw invalidHandler();
  const definition = value as Partial<HandlerDefinition>;
  if (
    definition.$feature !== handlerBrand
    || typeof definition.handle !== 'function'
  ) throw invalidHandler();
  if (definition.adapter !== undefined && (typeof definition.adapter !== 'string' || !definition.adapter.trim())) throw invalidHandler();
  if (definition.event !== undefined && typeof definition.event !== 'string') {
    throw invalidHandler();
  }
  return definition as HandlerDefinition;
}

function invalidHandler(): TypeError {
  return new TypeError('Handler module must default-export a handler: export default handler((event) => { … }), without a name (the directory is the event)');
}
