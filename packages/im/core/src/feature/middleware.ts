/**
 * IM authoring defaults; the underlying Feature remains transport independent.
 * @module zhin.js/middleware
 */
export {
  middlewareFeatureId,
  type MiddlewareContinuation,
  type MiddlewareDefinitionBase,
  type MiddlewareNext,
  type MiddlewarePhase,
  type MiddlewareTarget,
  type OutboundMiddlewareNext,
} from '@zhin.js/middleware';
import {
  defineMiddleware as defineFeatureMiddleware,
  type MiddlewareAuthoringDefinition,
  type MiddlewareContext as FeatureMiddlewareContext,
  type MiddlewareDefinition as FeatureMiddlewareDefinition,
  type MiddlewareNext,
  type OutboundMiddlewareNext,
} from '@zhin.js/middleware';
import type { Message, OutboundEnvelope } from '../plugin-runtime/im/contracts.js';

export type MiddlewareContext<
  TInput = Message,
  TConfig = unknown,
  TAdapter extends string | undefined = undefined,
> = FeatureMiddlewareContext<TInput, TConfig, TAdapter>;

export type MiddlewareDefinition<
  TInput = Message,
  TConfig = unknown,
  TAdapter extends string | undefined = string | undefined,
> = FeatureMiddlewareDefinition<TInput, TConfig, TAdapter>;

/** Incoming IM middleware receives Message; outbound middleware receives its envelope. */
export function defineMiddleware<TInput = Message, TConfig = unknown>(
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function defineMiddleware<TInput = OutboundEnvelope, TConfig = unknown>(
  target: 'outbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: OutboundMiddlewareNext,
  ) => void | Promise<void>,
  options?: Record<string, unknown>,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
export function defineMiddleware<TInput = Message, TConfig = unknown>(
  target: 'inbound',
  handle: (
    this: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    context: FeatureMiddlewareContext<TInput, TConfig, undefined>,
    next: MiddlewareNext,
  ) => unknown,
  options?: Record<string, unknown>,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function defineMiddleware<TInput = OutboundEnvelope, TConfig = unknown>(
  definition: Extract<MiddlewareAuthoringDefinition<TInput, TConfig>, { readonly target: 'outbound' }>,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'outbound' }>>;
export function defineMiddleware<TInput = Message, TConfig = unknown>(
  definition: Extract<MiddlewareAuthoringDefinition<TInput, TConfig>, { readonly target?: 'inbound' }>,
): Readonly<Extract<FeatureMiddlewareDefinition<TInput, TConfig>, { readonly target: 'inbound' }>>;
export function defineMiddleware<TInput, TConfig>(
  first: unknown,
  second?: unknown,
  third?: unknown,
): Readonly<FeatureMiddlewareDefinition<TInput, TConfig>> {
  const define = defineFeatureMiddleware as (
    a: unknown,
    b?: unknown,
    c?: unknown,
  ) => Readonly<FeatureMiddlewareDefinition<TInput, TConfig>>;
  return define(first, second, third);
}

export { outboundPresentationToken } from '../plugin-runtime/im/outbound-renderer.js';
export type {
  OutboundPresentation, OutboundPresentationContext, OutboundPresentationMode,
  OutboundPresentationPreferences,
} from '../plugin-runtime/im/outbound-renderer.js';
