import type { CapabilityOperationFactory } from './operation-resources.js';
import type { PluginId } from '../identity.js';
import type { RuntimeSnapshot } from '../snapshot.js';

/** @internal Author binding carried by an operation input, never by global state. */
export const operationInputBinding = Symbol.for('zhin.operation-input-binding/1');

/** @internal Retirement of the input's actual operation, independent of transport. */
export const operationInputSignal = Symbol.for('zhin.operation-input-signal/1');

export interface OperationInputLifetime {
  [operationInputSignal](): AbortSignal | undefined;
}

/** @internal Read the operation hook, never similarly named metadata fields. */
export function readOperationInputSignal(input: unknown): AbortSignal | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const read = (input as Partial<OperationInputLifetime>)[operationInputSignal];
  return typeof read === 'function' ? read.call(input) : undefined;
}

export interface OperationInputBinding {
  [operationInputBinding](owner: PluginId, snapshot: RuntimeSnapshot): unknown;
}

/**
 * @internal The exact generation snapshot of the operation an input belongs to. A Feature
 * projection obtained through `context.project()` was built against a projection-time view of
 * the generation, not the committed snapshot the operation runs on; services that accept the
 * operation's input read this hook so they bind to that operation instead of their own view.
 */
export const operationInputSnapshot = Symbol.for('zhin.operation-input-snapshot/1');

export interface OperationInputSnapshot {
  [operationInputSnapshot](): RuntimeSnapshot | undefined;
}

/** @internal Read the operation's snapshot hook, never similarly named metadata fields. */
export function readOperationInputSnapshot(input: unknown): RuntimeSnapshot | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const read = (input as Partial<OperationInputSnapshot>)[operationInputSnapshot];
  return typeof read === 'function' ? read.call(input) : undefined;
}

/** @internal Features remain neutral about the operation's message or transport. */
export function bindOperationInput<TInput>(input: TInput, owner: PluginId, snapshot: RuntimeSnapshot): TInput {
  if (!input || typeof input !== 'object') return input;
  const binding = (input as Partial<OperationInputBinding>)[operationInputBinding];
  return typeof binding === 'function' ? binding.call(input, owner, snapshot) as TInput : input;
}

/** @internal Factory carried only by framework-controlled source objects. */
export const operationInputResources = Symbol.for('zhin.operation-input-resources/1');
export interface OperationInputResources {
  [operationInputResources](snapshot: RuntimeSnapshot): CapabilityOperationFactory | undefined;
}
/** User text and JSON properties cannot provide the symbol hook or a held generation. */
export function readOperationInputResources(input: unknown, snapshot: RuntimeSnapshot): CapabilityOperationFactory | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const read = (input as Partial<OperationInputResources>)[operationInputResources];
  return typeof read === 'function' ? read.call(input, snapshot) : undefined;
}

/**
 * @internal ADR 0061: the outcome ledger of the inbound message an input belongs to, carried only by
 * framework messages. `CommandIndex.dispatch` reports through it the refusal of a command a plugin
 * dispatched from that message (#1250 第 84 批): no Core dispatcher records that dispatch.
 */
export const operationInputOutcome = Symbol.for('zhin.operation-input-outcome/1');

/** One outcome candidate a Feature reports for the message an input belongs to. */
export interface OperationInputOutcomeCandidate {
  readonly outcome: 'refused';
  /** Closed refusal code (UserFacingError `reason`), else `user_facing_error`. */
  readonly reason: string;
  readonly stage: 'command';
  readonly command?: string;
  readonly owner?: PluginId;
}
export interface OperationInputOutcome {
  [operationInputOutcome](candidate: OperationInputOutcomeCandidate): boolean;
}
/** False when the input has no outcome ledger (not a framework message, or already settled). */
export function reportOperationInputOutcome(input: unknown, candidate: OperationInputOutcomeCandidate): boolean {
  if (!input || typeof input !== 'object') return false;
  const report = (input as Partial<OperationInputOutcome>)[operationInputOutcome];
  return typeof report === 'function' ? report.call(input, candidate) === true : false;
}
