import type { Message } from 'zhin.js';

interface AgentSecurityModule {
  readonly getCurrentCommMessage: () => Message | undefined;
}

const AGENT_PACKAGE_MISSING = /Cannot find (?:package|module) ['"]@zhin\.js\/agent['"]/u;

/**
 * The message whose Agent turn is running the current tool. `@zhin.js/agent` is an optional peer, and
 * the Tool Feature loads every tool at startup with or without it, so it must only be imported here, at
 * call time. Without the package no Agent turn exists and there is no message; any other failure is rethrown.
 */
export async function currentCommMessage(
  loadAgent: () => Promise<AgentSecurityModule> = () => import('@zhin.js/agent/security'),
): Promise<Message | undefined> {
  let agent: AgentSecurityModule;
  try {
    agent = await loadAgent();
  } catch (error) {
    if (isAgentPackageMissing(error)) return undefined;
    throw error;
  }
  return agent.getCurrentCommMessage();
}

/** True only when `@zhin.js/agent` itself is absent, not when an installed Agent fails to load. */
function isAgentPackageMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND'
    && AGENT_PACKAGE_MISSING.test(error.message);
}
