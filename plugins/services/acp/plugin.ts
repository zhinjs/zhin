import {
  definePlugin,
  definePluginCapabilityGraph,
  pluginConsoleRpcToken,
} from 'zhin.js';
import { getLogger } from '@zhin.js/logger';
import { resolveAcpConfig, type AcpPluginConfig } from './src/config.js';
import { createAcpConsoleRpc } from './src/console.js';
import { acpPoolStore } from './src/runtime.js';
import { AcpSessionPool } from './src/session-pool.js';

const logger = getLogger('acp');

/**
 * `@zhin.js/acp` Plugin Runtime entry (ADR 0070).
 *
 * Owns the generation-scoped {@link AcpSessionPool} resource, exposes the
 * Console management RPC for `pages/index`, and terminates all ACP coding-agent
 * subprocess trees cleanly on HMR replacement or shutdown.
 */
export default definePlugin<AcpPluginConfig>({
  name: 'acp',
  messageTemplates: false,
  capabilityGraph: definePluginCapabilityGraph({
    provides: [acpPoolStore, pluginConsoleRpcToken],
    features: {
      commands: [
        'acp/[[...prompt]]',
        'acp/kill/[[id]]',
        'acp/ls',
        'acp/presets',
        'acp/stop/[[id]]',
        'acp/use/[target]',
      ],
      tools: ['list', 'send', 'cancel', 'close'],
      pages: ['index'],
    },
  }),
  setup(context) {
    const config = resolveAcpConfig(context.config.get());
    const pool = new AcpSessionPool(config);
    acpPoolStore.provide(context, pool);

    if (!config.enabled) {
      logger.debug('[ACP] service disabled via config (enabled: false)');
      context.lifecycle.add(async () => {
        await pool.dispose();
      });
      return {
        consoleRpc: createAcpConsoleRpc(pool),
      };
    }

    const agentCount = Object.keys(config.agents).length;
    logger.debug(
      `[ACP] ready (${agentCount} agent(s), ${config.allowedRoots.length} allowed root(s), maxSessions=${config.maxSessions})`,
    );

    context.events.on('hmr.resume', async ({ details }) => {
      if (details.outcome === 'committed' && details.receiver.state === 'replaced') {
        await pool.dispose();
      }
    });

    context.lifecycle.add(async () => {
      logger.debug('[ACP] disposing session pool and terminating active coding-agent subprocesses');
      await pool.dispose();
    });

    return {
      consoleRpc: createAcpConsoleRpc(pool),
    };
  },
});
