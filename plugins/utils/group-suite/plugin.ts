import {
  definePlugin,
  definePluginCapabilityGraph,
  databaseHostToken,
  pluginConsoleRpcToken,
} from 'zhin.js';
import { memberWelcomeOwnerToken, outboundMessageToken } from '@zhin.js/core/runtime';
import { groupSuiteConfigStore, resolveGroupSuiteConfig, type GroupSuiteConfig } from './src/config.js';
import { createGroupSuiteConsoleRpc } from './src/console.js';
import { createInMemoryGroupSuiteDb, type GroupSuiteMemoryDb } from './src/memory-store.js';
import { createGroupSuiteRuntime, groupSuiteRuntimeStore } from './src/runtime-state.js';
import { defineGroupSuiteTables } from './src/tables.js';

/**
 * Plugin Runtime:
 * - checkin / teach / stats commands + keyword middleware
 * - DB: prefer `databaseHostToken`; else in-memory fallback
 * - Stats writes run inside admitted schedule/query operations
 */
export default definePlugin<GroupSuiteConfig>({
  name: 'group-suite',
  // The welcome text and taught answers are templates; quoted data goes through `src/echo.ts`.
  messageTemplates: true,
  capabilityGraph: definePluginCapabilityGraph({
    provides: [groupSuiteRuntimeStore, pluginConsoleRpcToken],
    injects: [databaseHostToken, memberWelcomeOwnerToken, outboundMessageToken],
    features: {
      commands: [
        'checkin',
        'forget',
        'join-approve',
        'join-reject',
        'join-requests',
        'keyword-add/[keyword]',
        'keyword-list',
        'keyword-remove/[keyword]',
        'mypoints',
        'mystats',
        'rank',
        'stats',
        'stats-card',
        'stats-rank',
        'stats-week',
        'teach',
        'teach-list/[[page]]',
        'teach-regex',
      ],
      handlers: ['join-request', 'welcome'],
      middlewares: ['keyword-reply', 'stats-count', 'teach-reply'],
      schedules: ['flush-stats'],
      skills: ['checkin', 'group-daily-analysis'],
      tools: [
        'skill/checkin/checkin_query',
        'skill/checkin/checkin_rank',
        'skill/group-daily-analysis/group_announce',
        'skill/group-daily-analysis/stats_query',
        'skill/group-daily-analysis/stats_user',
      ],
      pages: ['index'],
    },
  }),
  setup(context) {
    // host 与 memory 模型表面结构兼容（where 均返回 PromiseLike），可直接互换。
    const db: GroupSuiteMemoryDb = (() => {
      if (context.resources.has(databaseHostToken)) {
        const host = context.resources.use(databaseHostToken);
        defineGroupSuiteTables(host);
        return host;
      }
      return createInMemoryGroupSuiteDb();
    })();
    const config = resolveGroupSuiteConfig(context.config.get());
    if (config.keywordReply && !config.ephemeralKeywords) {
      // Fail before activation rather than claiming durable keywords in a memory fallback.
      if (!context.resources.has(databaseHostToken)) throw new Error('Persistent keywords require a Database Host; demos may explicitly set ephemeralKeywords: true');
      void context.resources.use(databaseHostToken).state;
    }
    const runtime = groupSuiteRuntimeStore.provide(context, createGroupSuiteRuntime(db));
    // ADR 0050 / 0055: points, teach limits and the welcome text may differ per adapter / account / group.
    groupSuiteConfigStore.provide(context, {
      configFor: target => context.configFor(target as Parameters<typeof context.configFor>[0]),
    });
    return {
      consoleRpc: createGroupSuiteConsoleRpc(runtime, {
        // Persistent keywords live in the Database Host state; the Console reads them via the keyword index.
        keywordState: () => context.resources.has(databaseHostToken)
          ? context.resources.use(databaseHostToken).state
          : undefined,
        config: () => context.config.get(),
        configFor: target => context.configFor(target as Parameters<typeof context.configFor>[0]),
      }),
    };
  },
});
