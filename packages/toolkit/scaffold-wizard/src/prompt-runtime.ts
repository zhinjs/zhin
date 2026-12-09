/**
 * Lazily loads `inquirer` only when an interactive CLI wizard actually prompts a human.
 * Non-interactive consumers (such as `@zhin.js/gateway`) never pay the ~25–30 MB RSS cost.
 */
import type inquirerType from 'inquirer';

type InquirerModule = typeof import('inquirer');

let cached: Promise<InquirerModule> | undefined;

function loadInquirer(): Promise<InquirerModule> {
  return (cached ??= import('inquirer'));
}

export const lazyInquirer: Pick<typeof inquirerType, 'prompt'> = {
  prompt: (async (...args: unknown[]) => {
    const mod = await loadInquirer();
    return (mod.default.prompt as (...p: unknown[]) => Promise<unknown>)(...args);
  }) as typeof inquirerType.prompt,
};
