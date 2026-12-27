import {
  databaseHostToken,
  definePlugin,
  definePluginCapabilityGraph,
  pluginConsoleRpcToken,
} from 'zhin.js';
import { messageBusToken } from 'zhin.js/core/runtime';
import { gameIndexStore } from './src/catalog.js';
import { createGameHubConsoleRpc } from './src/console.js';
import { createGameHubScopeTracker, gameHubScopeStore } from './src/scope-tracker.js';

/**
 * Plugin Runtime game hub — commands read the generation-owned GameIndex projection.
 * Interactive hub menus are deferred; `/games` command shows help text.
 */
export default definePlugin({
  name: 'game-hub',
  messageTemplates: false,
  capabilityGraph: definePluginCapabilityGraph({
    provides: [pluginConsoleRpcToken, gameHubScopeStore],
    injects: [gameIndexStore, databaseHostToken, messageBusToken],
    features: {
      commands: ['games/[[action]]', '战绩', '排行/[[query]]'],
      skills: ['game-hub'],
      tools: ['skill/game-hub/game_catalog'],
      pages: ['index'],
    },
  }),
  setup(context) {
    let state;
    if (context.resources.has(databaseHostToken)) {
      try {
        state = context.resources.use(databaseHostToken).state;
      } catch {
        state = undefined;
      }
    }
    const tracker = gameHubScopeStore.provide(context, createGameHubScopeTracker(state));
    if (context.resources.has(messageBusToken)) {
      const bus = context.resources.use(messageBusToken);
      const off = bus.on('message.receive', (msg) => {
        if (msg?.conversation) {
          tracker.recordTarget(msg.conversation, msg.sender);
        }
      });
      context.lifecycle.add(off);
    }
    return {
      consoleRpc: createGameHubConsoleRpc(gameIndexStore.get(context), { tracker }),
    };
  },
});
