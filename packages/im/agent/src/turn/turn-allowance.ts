/**
 * What the caller of a delegated turn (a remote Agent over A2A) lets it use: tools and a budget.
 * Tools are removed before the turn starts; the budget is kept here, at the same two places every turn
 * passes through: the model request meter and the tool execution authority.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { ProviderBudgetError } from '@zhin.js/ai/provider';
import type { NameScope } from '@zhin.js/harness';

export interface TurnAllowanceBudget {
  readonly modelCalls?: number;
  readonly tokens?: number;
  /** Tool calls that are not read-only. */
  readonly sideEffects?: number;
}

/** Only narrows: it never adds a tool the turn would not have, nor lifts another limit. */
export interface TurnAllowancePolicy {
  /** Tools the turn may use, by name; absent: no restriction. */
  readonly tools?: NameScope;
  /** An absent key is not limited. */
  readonly budget?: TurnAllowanceBudget;
}

export interface TurnAllowanceUse {
  readonly modelCalls: number;
  readonly tokens: number;
  readonly sideEffects: number;
}

/** One model request set aside before it is sent; the first `settle` replaces it with what it really used. */
export interface TurnAllowanceHold {
  /** `undefined`: the request cost nothing (never sent, or refused by the service). */
  settle(tokens: number | undefined): void;
}

export class TurnAllowance {
  readonly #budget: TurnAllowanceBudget;
  readonly #spent = { modelCalls: 0, tokens: 0, sideEffects: 0 };
  #heldTokens = 0;
  #refused?: 'modelCalls' | 'tokens';
  #unanswered = false;
  #closed = false;

  constructor(budget: TurnAllowanceBudget) { this.#budget = budget; }

  get spent(): TurnAllowanceUse { return Object.freeze({ ...this.#spent }); }
  /** The key that made the latest model request impossible; cleared once a later request fits. */
  get refused(): 'modelCalls' | 'tokens' | undefined { return this.#refused; }

  /** The request for the turn's real answer was refused, and no later request fitted. */
  get unanswered(): boolean { return this.#unanswered && this.#refused !== undefined; }
  /** Called where a failed recovery or continuation request leaves the task unanswered; counts only after a refusal. */
  noteUnanswered(): void { this.#unanswered = this.#refused !== undefined; }

  /** One model call is left: it belongs to the answer, not to an optional request. */
  get onLastModelCall(): boolean { return (this.#budget.modelCalls ?? Infinity) - this.#spent.modelCalls <= 1; }

  /** Sets `tokens` aside for one model request, or throws before anything is sent. */
  reserveModelCall(tokens: number): TurnAllowanceHold | undefined {
    if (this.#closed) return undefined;
    const { modelCalls = Infinity, tokens: maxTokens = Infinity } = this.#budget;
    this.#refused = this.#spent.modelCalls + 1 > modelCalls ? 'modelCalls'
      : this.#spent.tokens + this.#heldTokens + tokens > maxTokens ? 'tokens' : undefined;
    if (this.#refused) throw new ProviderBudgetError(`turn-${this.#refused === 'tokens' ? 'tokens' : 'model-calls'}`);
    this.#spent.modelCalls += 1;
    this.#heldTokens += tokens;
    let settled = false;
    return {
      settle: used => {
        if (settled) return;
        settled = true;
        this.#heldTokens -= tokens;
        if (used === undefined) this.#spent.modelCalls -= 1;
        else this.#spent.tokens += used;
      },
    };
  }

  /** Counts one tool call with side effects; `false` when none is left. */
  takeSideEffect(): boolean {
    if (this.#closed) return true;
    if (this.#spent.sideEffects + 1 > (this.#budget.sideEffects ?? Infinity)) return false;
    this.#spent.sideEffects += 1;
    return true;
  }

  /**
   * The turn has settled. A timer or worker first started inside the turn keeps its async context and later
   * serves other chats: their requests must not be charged to, or refused by, this turn.
   */
  close(): void { this.#closed = true; }
}

const current = new AsyncLocalStorage<TurnAllowance | undefined>();

/** Runs a turn under its own allowance; `undefined` leaves it unlimited, whatever context it was started from. */
export function runWithTurnAllowance<T>(allowance: TurnAllowance | undefined, run: () => T): T {
  return current.run(allowance, run);
}

export function currentTurnAllowance(): TurnAllowance | undefined { return current.getStore(); }
