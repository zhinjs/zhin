import type { PluginId } from '@zhin.js/kernel';

/** The command that was running when it threw. */
export interface CommandFailure {
  readonly command: string;
  readonly owner: PluginId;
}

const failures = new WeakMap<object, CommandFailure>();

/** Remembers which command threw `error`; the error itself stays as it was thrown. */
export function rememberCommandFailure(error: unknown, failure: CommandFailure): void {
  if (typeof error === 'object' && error !== null) failures.set(error, failure);
}

/** The command that threw `error`, when a command dispatch did. */
export function commandFailureOf(error: unknown): CommandFailure | undefined {
  return typeof error === 'object' && error !== null ? failures.get(error) : undefined;
}
