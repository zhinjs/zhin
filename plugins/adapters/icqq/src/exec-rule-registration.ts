import type { registerSensitiveExecCommand } from '@zhin.js/agent';
import { icqqSensitiveExecRule } from './sensitive-commands.js';

interface AgentExecPolicyModule {
  readonly registerSensitiveExecCommand: typeof registerSensitiveExecCommand;
}

const AGENT_PACKAGE_MISSING = /Cannot find (?:package|module) ['"]@zhin\.js\/agent['"]/u;

/**
 * Register the `icqq` CLI rule with the Agent exec policy. `@zhin.js/agent` is an optional peer, so it
 * must only be imported here, at setup time. Without the package there is no exec policy to inform and
 * registration is skipped. Any other failure is rethrown: an installed Agent never runs without the rule.
 */
export async function registerIcqqExecRule(
  loadAgent: () => Promise<AgentExecPolicyModule> = () => import('@zhin.js/agent'),
): Promise<() => void> {
  let agent: AgentExecPolicyModule;
  try {
    agent = await loadAgent();
  } catch (error) {
    if (isAgentPackageMissing(error)) return () => {};
    throw error;
  }
  return agent.registerSensitiveExecCommand(icqqSensitiveExecRule);
}

/** True only when `@zhin.js/agent` itself is absent, not when an installed Agent fails to load. */
function isAgentPackageMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND'
    && AGENT_PACKAGE_MISSING.test(error.message);
}
