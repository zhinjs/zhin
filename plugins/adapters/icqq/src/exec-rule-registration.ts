import type { registerSensitiveExecCommand } from '@zhin.js/agent';
import { getLogger } from '@zhin.js/logger';
import { icqqSensitiveExecRule } from './sensitive-commands.js';

interface AgentExecPolicyModule {
  readonly registerSensitiveExecCommand: typeof registerSensitiveExecCommand;
}

const logger = getLogger('icqq');
const AGENT_PACKAGE_MISSING = /Cannot find (?:package|module) ['"]@zhin\.js\/agent['"]/u;

/**
 * Register the `icqq` CLI rule with the Agent exec policy. `@zhin.js/agent` is an optional peer, so it
 * must only be imported here, at setup time. Without the package there is no exec policy to inform and
 * registration is skipped. An Agent that resolves but fails to load is rethrown, not skipped.
 */
export async function registerIcqqExecRule(
  loadAgent: () => Promise<AgentExecPolicyModule> = () => import('@zhin.js/agent'),
): Promise<() => void> {
  let agent: AgentExecPolicyModule;
  try {
    agent = await loadAgent();
  } catch (error) {
    if (isAgentPackageMissing(error)) {
      logger.debug('@zhin.js/agent is not installed: skipped registering the icqq exec rule');
      return () => {};
    }
    throw error;
  }
  return agent.registerSensitiveExecCommand(icqqSensitiveExecRule);
}

/**
 * True when `@zhin.js/agent` itself cannot be resolved, not when one of its dependencies is missing.
 * Bun reports an Agent without its built entry the same way as an absent one; such an Agent cannot start.
 */
function isAgentPackageMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND'
    && AGENT_PACKAGE_MISSING.test(error.message);
}
