/**
 * Zero-boilerplate authoring helpers, the same call in a single file and in convention directories.
 *
 * `plugin.ts`: `command('hello', fn, opts)` registers the `hello` command.
 * `commands/hello/index.ts`: `export default command(fn, opts)` — same call without the name,
 * which comes from the directory. `handler`, `middleware`, `component` and `schedule` follow the
 * same rule (name first in a single file, omitted in a convention file).
 *
 * When invoked inside a plugin module evaluated by Zhin's runtime loader,
 * named calls (`command('hello', fn)`, `schedule('morning', '0 0 9 * * *', fn)`, etc.)
 * register directly into the current generation's `AsyncLocalStorage` collector.
 * Unnamed calls (`export const status = command(() => ...)`) return standard branded
 * capability definitions discovered via module named exports.
 *
 * @module zhin.js
 */
import { recordAmbientCapability } from '@zhin.js/kernel';
import {
  commandFeatureId,
  defineCommand,
  type CommandAuthoringDefinition,
  type CommandContext,
  type CommandDefinition,
  type CommandMessage,
  type CommandOptions,
  type CommandParams,
  type CommandShorthandOptions,
  type DeclaredCommandAdapter,
  type TypedCommandContext,
  type TypedCommandDefinition,
} from '@zhin.js/core/feature/command';
import {
  componentFeatureId,
  defineComponent,
  type ComponentContext,
  type ComponentDefinition,
  type ComponentShorthandOptions,
} from '@zhin.js/core/feature/component';
import {
  defineMiddleware as defineFeatureMiddleware,
  type MiddlewareContext as FeatureMiddlewareContext,
  type MiddlewareDefinition as FeatureMiddlewareDefinition,
  type MiddlewareDefinitionBase,
  type MiddlewareNext,
  type MiddlewarePhase,
  type MiddlewareTarget,
  type OutboundMiddlewareNext,
} from '@zhin.js/core/feature/middleware';
import {
  defineMiddleware as defineMiddlewarePackage,
  middlewareFeatureId,
  type MiddlewareAuthoringDefinition,
  type MiddlewareDefinition as PackageMiddlewareDefinition,
} from '@zhin.js/middleware';
import {
  defineSchedule,
  parseScheduleDefinition,
  scheduleFeatureId,
  type ScheduleContext,
  type ScheduleDefiner,
  type ScheduleDefinition,
  type ScheduleShorthandOptions,
} from '@zhin.js/core/feature/schedule';
import {
  component as coreComponent,
  type ComponentCall,
  type Message,
} from '@zhin.js/core';
import type { OutboundEnvelope } from '@zhin.js/core/runtime';
import {
  defineHandler as defineCoreHandler,
  handlerFeatureId,
  type HandlerContext,
  type HandlerDefinition,
  type HandlerEventMap,
} from '@zhin.js/core/feature/handler';

function hasFeatureBrand(value: unknown, brand: string): boolean {
  return Boolean(
    value
    && typeof value === 'object'
    && '$feature' in value
    && (value as { readonly $feature?: unknown }).$feature === brand,
  );
}

// ── command ──────────────────────────────────────────────────────────────

export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
>(
  name: string,
  execute: (context: CommandContext<TConfig, TInput, undefined>) => TResult | Promise<TResult>,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, undefined, {}, {}>>;
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandShorthandOptions<TConfig, TResult, TInput, P, O> = CommandShorthandOptions<TConfig, TResult, TInput, P, O>,
>(
  name: string,
  execute: (context: TypedCommandContext<TConfig, TInput, DeclaredCommandAdapter<D>, P, O>) => TResult | Promise<TResult>,
  options: CommandShorthandOptions<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  TAdapter extends string | undefined = undefined,
>(
  name: string,
  definition:
    | CommandDefinition<TConfig, TResult, TInput, TAdapter>
    | (Omit<CommandDefinition<TConfig, TResult, TInput, TAdapter>, '$feature' | '$parameter' | 'execute' | 'reply'> & (
      | { execute(context: CommandContext<TConfig, TInput, TAdapter>): TResult | Promise<TResult> }
      | { readonly reply: TResult; readonly execute?: undefined }
    )),
): Readonly<CommandDefinition<TConfig, TResult, TInput, TAdapter>>;
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
>(
  execute: (context: CommandContext<TConfig, TInput, undefined>) => TResult | Promise<TResult>,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, undefined, {}, {}>>;
/** Convention-file form of `command(name, execute, options)`: the name comes from the directory. */
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandShorthandOptions<TConfig, TResult, TInput, P, O> = CommandShorthandOptions<TConfig, TResult, TInput, P, O>,
>(
  execute: (context: TypedCommandContext<TConfig, TInput, DeclaredCommandAdapter<D>, P, O>) => TResult | Promise<TResult>,
  options: CommandShorthandOptions<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
/** Convention-file form with full inference, same as `defineCommand({...})` (including `adapter`). */
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> = CommandAuthoringDefinition<TConfig, TResult, TInput, P, O>,
>(
  definition: CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
export function command<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
>(
  definition: Omit<CommandDefinition<TConfig, TResult, TInput, undefined>, '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'> & {
    readonly params?: P;
    readonly options?: O;
  } & (
    | { execute(context: CommandContext<TConfig, TInput, undefined>): TResult | Promise<TResult> }
    | { readonly reply: TResult; readonly execute?: undefined }
  ),
): Readonly<CommandDefinition<TConfig, TResult, TInput, undefined>>;
export function command(
  first: unknown,
  second?: unknown,
  third?: unknown,
): Readonly<CommandDefinition> {
  if (typeof first === 'string') {
    let def: Readonly<CommandDefinition>;
    if (typeof second === 'function') {
      if (third !== undefined) {
        if (!third || typeof third !== 'object' || Array.isArray(third)) {
          throw new TypeError('Command options must be an object');
        }
        def = defineCommand(second as never, third as never) as Readonly<CommandDefinition>;
      } else {
        def = defineCommand(second as never);
      }
    } else if (hasFeatureBrand(second, 'zhin.command/1')) {
      def = second as Readonly<CommandDefinition>;
    } else {
      def = defineCommand(second as never);
    }
    recordAmbientCapability(String(commandFeatureId), first, def);
    return def;
  }
  return defineCommand(first as never, second as never) as Readonly<CommandDefinition>;
}

// ── handler ──────────────────────────────────────────────────────────────

export function handler<
  K extends keyof HandlerEventMap & string,
  TConfig = unknown,
>(
  name: string,
  event: K,
  handle: (
    this: HandlerContext<TConfig>,
    ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
  ) => void | Promise<void>,
  options?: { readonly adapter?: string },
): Readonly<HandlerDefinition<K, TConfig>>;
export function handler<TConfig = unknown>(
  name: string,
  event: string,
  handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
  options?: { readonly adapter?: string },
): Readonly<HandlerDefinition<string, TConfig>>;
export function handler<
  K extends keyof HandlerEventMap & string,
  TConfig = unknown,
>(
  event: K,
  handle: (
    this: HandlerContext<TConfig>,
    ...args: HandlerEventMap[K] extends unknown[] ? HandlerEventMap[K] : unknown[]
  ) => void | Promise<void>,
  options?: { readonly adapter?: string },
): Readonly<HandlerDefinition<K, TConfig>>;
export function handler<TConfig = unknown>(
  event: string,
  handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
  options?: { readonly adapter?: string },
): Readonly<HandlerDefinition<string, TConfig>>;
export function handler<K extends string = string, TConfig = unknown>(
  name: string,
  definition:
    | HandlerDefinition<K, TConfig>
    | { readonly event?: K; readonly adapter?: string; handle(this: HandlerContext<TConfig>, ...args: unknown[]): void | Promise<void> },
): Readonly<HandlerDefinition<K, TConfig>>;
export function handler<TConfig = unknown>(
  handle: (this: HandlerContext<TConfig>, ...args: unknown[]) => void | Promise<void>,
): Readonly<HandlerDefinition<string, TConfig>>;
export function handler<K extends string = string, TConfig = unknown>(
  definition: { readonly event?: K; readonly adapter?: string; handle(this: HandlerContext<TConfig>, ...args: unknown[]): void | Promise<void> },
): Readonly<HandlerDefinition<K, TConfig>>;
export function handler(
  first: unknown,
  second?: unknown,
  third?: unknown,
  fourth?: unknown,
): Readonly<HandlerDefinition> {
  if (typeof first === 'string') {
    if (typeof second === 'string') {
      const opts = (fourth && typeof fourth === 'object' ? fourth : {}) as Record<string, unknown>;
      const def = defineCoreHandler({ ...opts, event: second, handle: third } as never);
      recordAmbientCapability(String(handlerFeatureId), first.replaceAll('.', '/'), def);
      return def;
    }
    if (typeof second === 'function') {
      const opts = (third && typeof third === 'object' ? third : {}) as Record<string, unknown>;
      return defineCoreHandler({ ...opts, event: first, handle: second } as never);
    }
    const def = hasFeatureBrand(second, 'zhin.handler/1')
      ? (second as Readonly<HandlerDefinition>)
      : defineCoreHandler(second as never);
    recordAmbientCapability(String(handlerFeatureId), first.replaceAll('.', '/'), def);
    return def;
  }
  if (typeof first === 'function') {
    return defineCoreHandler({ handle: first } as never);
  }
  return defineCoreHandler(first as never);
}

// ── middleware ───────────────────────────────────────────────────────────

type InboundMwOptions = Omit<MiddlewareDefinitionBase<undefined>, '$feature' | 'phase' | 'order'> & {
  readonly phase?: MiddlewarePhase;
  readonly stage?: MiddlewarePhase;
  readonly order?: number;
};

type OutboundMwOptions = Omit<MiddlewareDefinitionBase<undefined>, '$feature' | 'phase' | 'order' | 'permit'> & {
  readonly phase?: MiddlewarePhase;
  readonly stage?: MiddlewarePhase;
  readonly order?: number;
  readonly incremental?: true;
};

export function middleware<TInput = OutboundEnvelope, TConfig = unknown>(
  name: string,
  target: 'outbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: OutboundMiddlewareNext,
  ) => void | Promise<void>,
  options?: OutboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
export function middleware<TInput = Message, TConfig = unknown>(
  name: string,
  target: 'inbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
  options?: InboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function middleware<TInput = OutboundEnvelope, TConfig = unknown>(
  target: 'outbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: OutboundMiddlewareNext,
  ) => void | Promise<void>,
  options?: OutboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
export function middleware<TInput = Message, TConfig = unknown>(
  target: 'inbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
  options?: InboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function middleware<TInput = Message, TConfig = unknown>(
  name: string,
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
  options?: InboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function middleware<TInput = Message, TConfig = unknown>(
  name: string,
  definition: FeatureMiddlewareDefinition<TInput, TConfig, string | undefined>,
): Readonly<FeatureMiddlewareDefinition<TInput, TConfig, string | undefined>>;
export function middleware<TInput = Message, TConfig = unknown>(
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
  options?: InboundMwOptions,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function middleware<TInput = Message, TConfig = unknown>(
  definition: Omit<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>, '$feature' | 'phase' | 'order' | 'target'> & {
    readonly target?: 'inbound';
    readonly phase?: MiddlewarePhase;
    readonly stage?: MiddlewarePhase;
    readonly order?: number;
  },
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function middleware<TInput = OutboundEnvelope, TConfig = unknown>(
  definition: Omit<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>, '$feature' | 'phase' | 'order'> & {
    readonly phase?: MiddlewarePhase;
    readonly stage?: MiddlewarePhase;
    readonly order?: number;
  },
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
export function middleware(
  first: unknown,
  second?: unknown,
  third?: unknown,
  fourth?: unknown,
): Readonly<FeatureMiddlewareDefinition<unknown>> {
  const defineMw = defineFeatureMiddleware as (
    a: unknown,
    b?: unknown,
    c?: unknown,
  ) => Readonly<FeatureMiddlewareDefinition<unknown>>;
  if (typeof first === 'string') {
    if ((second === 'inbound' || second === 'outbound') && typeof third === 'function') {
      const def = defineMw(second as MiddlewareTarget, third, fourth);
      recordAmbientCapability(String(middlewareFeatureId), first, def);
      return def;
    }
    if ((first === 'inbound' || first === 'outbound') && typeof second === 'function') {
      return defineMw(first as MiddlewareTarget, second, third);
    }
    if (typeof second === 'function') {
      const def = third !== undefined
        ? defineMw({ ...(third as Record<string, unknown>), handle: second })
        : defineMw(second);
      recordAmbientCapability(String(middlewareFeatureId), first, def);
      return def;
    }
    const def = hasFeatureBrand(second, 'zhin.middleware/1')
      ? (second as Readonly<FeatureMiddlewareDefinition<unknown>>)
      : defineMw(second);
    recordAmbientCapability(String(middlewareFeatureId), first, def);
    return def;
  }
  if (typeof first === 'function' && second !== undefined) {
    return defineMw({ ...(second as Record<string, unknown>), handle: first });
  }
  return defineMw(first);
}

// ── component ────────────────────────────────────────────────────────────

export function component<TProps = unknown, TResult = unknown, TConfig = unknown>(
  name: string,
  render: (props: TProps, context: ComponentContext<TConfig>) => TResult | Promise<TResult>,
  options?: ComponentShorthandOptions<TProps, TResult, TConfig>,
): Readonly<ComponentDefinition<TProps, TResult, TConfig>>;
export function component<TProps = unknown, TResult = unknown, TConfig = unknown>(
  name: string,
  definition: ComponentDefinition<TProps, TResult, TConfig>,
): Readonly<ComponentDefinition<TProps, TResult, TConfig>>;
export function component(
  name: string,
  props?: Record<string, unknown>,
): ComponentCall;
export function component<TProps = unknown, TResult = unknown, TConfig = unknown>(
  render: (props: TProps, context: ComponentContext<TConfig>) => TResult | Promise<TResult>,
  options?: ComponentShorthandOptions<TProps, TResult, TConfig>,
): Readonly<ComponentDefinition<TProps, TResult, TConfig>>;
export function component<TProps = unknown, TResult = unknown, TConfig = unknown>(
  definition: Omit<ComponentDefinition<TProps, TResult, TConfig>, '$feature'>,
): Readonly<ComponentDefinition<TProps, TResult, TConfig>>;
export function component(
  first: unknown,
  second?: unknown,
  third?: unknown,
): ComponentCall | Readonly<ComponentDefinition> {
  if (typeof first === 'string') {
    if (typeof second === 'function') {
      const def = defineComponent(second as never, third as never);
      recordAmbientCapability(String(componentFeatureId), first, def);
      return def;
    }
    if (hasFeatureBrand(second, 'zhin.component/1')) {
      const def = second as Readonly<ComponentDefinition>;
      recordAmbientCapability(String(componentFeatureId), first, def);
      return def;
    }
    return coreComponent(first, second as Record<string, unknown> | undefined);
  }
  return defineComponent(first as never, second as never);
}

// ── schedule ─────────────────────────────────────────────────────────────

export function schedule<TConfig = unknown>(
  name: string,
  cron: string,
  execute: (context: ScheduleContext<TConfig>) => void | Promise<void>,
  options?: ScheduleShorthandOptions<TConfig>,
): Readonly<ScheduleDefinition<TConfig>>;
export function schedule<TConfig = unknown>(
  name: string,
  definition: ScheduleDefinition<TConfig>,
): Readonly<ScheduleDefinition<TConfig>>;
export function schedule<TConfig = unknown>(
  cron: string,
  execute: (context: ScheduleContext<TConfig>) => void | Promise<void>,
  options?: ScheduleShorthandOptions<TConfig>,
): Readonly<ScheduleDefinition<TConfig>>;
export function schedule<TConfig = unknown>(
  definition: ScheduleDefinition<TConfig>,
): Readonly<ScheduleDefinition<TConfig>>;
export function schedule(
  first: unknown,
  second?: unknown,
  third?: unknown,
  fourth?: unknown,
): Readonly<ScheduleDefinition> {
  if (typeof first === 'string') {
    if (typeof second === 'string') {
      const def = defineSchedule(second, third as never, fourth as never);
      recordAmbientCapability(String(scheduleFeatureId), first, def);
      return def;
    }
    if (typeof second === 'function') {
      return defineSchedule(first, second as never, third as never);
    }
    const def = parseScheduleDefinition(second);
    recordAmbientCapability(String(scheduleFeatureId), first, def);
    return def;
  }
  return defineSchedule(first as never);
}

// ── typed plugin config ──────────────────────────────────────────────────
// `command.withConfig<Config>()({...})` fixes the plugin config type for a convention file,
// same as the underlying definers; params / options / props stay inferred.
command.withConfig = defineCommand.withConfig;
handler.withConfig = defineCoreHandler.withConfig;
/** `middleware.withConfig<Config>()`: inbound input defaults to `Message`, outbound to `OutboundEnvelope`. */
export interface ImMiddlewareDefiner<TConfig> {
  <TInput = OutboundEnvelope>(
    definition: Extract<MiddlewareAuthoringDefinition<TInput, TConfig>, { readonly target: 'outbound' }>,
  ): Readonly<Extract<PackageMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
  <TInput = Message>(
    definition: Extract<MiddlewareAuthoringDefinition<TInput, TConfig>, { readonly target?: 'inbound' }>,
  ): Readonly<Extract<PackageMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
}
middleware.withConfig = defineMiddlewarePackage.withConfig as <TConfig = unknown>() => ImMiddlewareDefiner<TConfig>;
component.withConfig = defineComponent.withConfig;
schedule.withConfig = defineSchedule.withConfig as <TConfig = unknown>() => ScheduleDefiner<TConfig>;
