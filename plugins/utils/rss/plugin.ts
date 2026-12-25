import { DataMigrationError, TargetMigrationScopes } from 'zhin.js/plugin-runtime';
import { createSubscriptionTargetMigration, subscriptionMigrationScope } from './src/target-migration.js';
import { feedText } from './src/literal.js';
import { projectLocaleToken, resolveLocale, type Locale } from 'zhin.js/i18n';
import {
  DeliveryRetryQueue,
  definePlugin,
  definePluginCapabilityGraph,
  logger,
  databaseHostToken,
  outboundHostToken,
  pluginConsoleRpcToken,
  pluginDataMigrationProviderToken,
  pluginTaskProviderToken,
  scheduleHostToken,
} from 'zhin.js';
import { createAdministratorRssState } from './src/storage.js';
import { AdministratorRssTasks } from './src/admin-tasks.js';
import { createRssConsoleRpc } from './src/console.js';
import { resolveRssConfig, type RssConfig } from './src/feed.js';
import {
  createInMemoryRssDb,
  RSS_SEEN_TABLE,
  RSS_SUBS_TABLE,
} from './src/db-store.js';
import { cleanOldSeen, pollAllFeeds } from './src/poll.js';
import { createRssHealthBook, rssRuntimeStore, type RssOutboundPush } from './src/runtime.js';

function defineRssTables(db: { define: (name: string, schema: Record<string, unknown>, options?: { addColumns: readonly string[] }) => void }): void {
  db.define(RSS_SUBS_TABLE, {
    url: { type: 'text', nullable: false },
    target_json: { type: 'text', nullable: true },
    feed_title: { type: 'text', default: '' },
    adapter_name: { type: 'text', nullable: false },
    endpoint_id: { type: 'text', default: '' },
    channel_type: { type: 'text', default: 'private' },
    channel_id: { type: 'text', nullable: false },
    creator_id: { type: 'text', default: '' },
    creator_name: { type: 'text', default: '' },
    created_at: { type: 'text', default: '' },
    locale: { type: 'text', length: 16, default: 'zh-CN' },
  }, { addColumns: ['locale', 'target_json'] });
  db.define(RSS_SEEN_TABLE, {
    feed_url: { type: 'text', nullable: false },
    item_guid: { type: 'text', nullable: false },
    item_title: { type: 'text', default: '' },
    seen_at: { type: 'text', default: '' },
  });
}

/**
 * Plugin Runtime:
 * - Commands: add/list/remove/check.
 * - DB: prefer `databaseHostToken`; else in-memory.
 * - Outbound: `outboundHostToken` pushes new items to subscriber channels.
 * - Cron: `scheduleHostToken` poll job when available.
 */
export default definePlugin<RssConfig>({
  name: 'rss',
  messageTemplates: false,
  capabilityGraph: definePluginCapabilityGraph({
    provides: [
      rssRuntimeStore,
      pluginConsoleRpcToken,
      pluginDataMigrationProviderToken,
      pluginTaskProviderToken,
    ],
    injects: [databaseHostToken, outboundHostToken, scheduleHostToken, projectLocaleToken],
    features: {
      commands: ['rss-add/[url]', 'rss-check/[[url]]', 'rss-list', 'rss-preview/[url]', 'rss-remove/[url]'],
      skills: ['rss'],
      tools: ['skill/rss/rss_list_subscriptions', 'skill/rss/rss_preview_feed'],
      pages: ['index'],
    },
  }),
  setup(context) {
    const config = resolveRssConfig(context.config.get());
    const database = context.resources.has(databaseHostToken) ? context.resources.use(databaseHostToken) : undefined;
    const db = database ? (() => {
      const host = database;
      defineRssTables(host);
      return host;
    })() : createInMemoryRssDb();

    const migrationScopes = database ? new TargetMigrationScopes({ pending: scope => scope.startsWith('historical:') }) : undefined;
    const dataMigration = database && migrationScopes
      ? createSubscriptionTargetMigration({ database, scopes: migrationScopes })
      : undefined;

    const outbound = context.resources.has(outboundHostToken) ? context.resources.use(outboundHostToken) : undefined;
    let outboundPush: RssOutboundPush | null = null;
    if (outbound) {
      outboundPush = async (input) => {
        if (!input.target) throw new DataMigrationError('unavailable', 'Historical RSS subscription awaits exact-target binding');
        if (!outbound.sendTarget) throw new Error('Canonical subscription delivery requires an exact-target Outbound Host');
        // ADR 0050 / 0055: pushes are not messages, so the plugin checks its own switch per target conversation.
        if (!context.isEnabledFor({ conversation: input.target })) return;
        const run = async () => { await outbound.sendTarget!(input.target!, feedText(input.content), { locale: input.locale }); };
        if (migrationScopes) await migrationScopes.run({ scope: subscriptionMigrationScope(input), run });
        else await run();
      };
    }
    const retry = new DeliveryRetryQueue({ name: 'rss' });
    context.lifecycle.add(() => retry.stop());
    let projectLocale: Locale | undefined;
    try {
      projectLocale = context.resources.use(projectLocaleToken);
    } catch {
      projectLocale = undefined;
    }
    const runtime = rssRuntimeStore.provide(context, Object.freeze({
      db,
      migrationScopes,
      locale: resolveLocale(projectLocale),
      config: Object.freeze({ ...config }),
      outbound: outboundPush,
      retry,
      health: createRssHealthBook(),
    }));

    // Keep optional in-memory/chat-only installations working. Administrator tasks
    // must have the real durable state port, exact outbound and an active scheduler.
    let administrator: AdministratorRssTasks | undefined;
    const structuredTasks = database && ['sqlite', 'mysql', 'pg'].includes(database.dialect);
    if (database && !structuredTasks) logger.warn('RSS 管理员任务持久化仅支持 SQLite、MySQL、PostgreSQL；聊天订阅保留现有存储方式');
    if (structuredTasks && database && outbound?.sendTarget && context.resources.has(scheduleHostToken)) {
      let state;
      try { state = database.state; } catch { /* No persistent state port: no administrator provider. */ }
      if (state) {
        administrator = new AdministratorRssTasks(createAdministratorRssState(database), outbound, config, undefined, runtime.locale,
          target => context.isEnabledFor({ conversation: target }));
        context.lifecycle.add(() => administrator?.stop());
      }
    }

    if (context.resources.has(scheduleHostToken)) {
      const schedule = context.resources.use(scheduleHostToken);
      const dispose = schedule.register({
        id: 'rss/poll_feeds',
        cron: config.pollCron,
        description: 'Poll RSS subscriptions',
        title: '轮询 RSS 订阅', titleI18n: { en: 'Poll RSS subscriptions' },
        async execute() {
          // Both pools share this existing registration. A slow chat feed does not
          // prevent administrator polling, and neither pool shares the other's cursor.
          const results = await Promise.allSettled([pollAllFeeds(runtime), administrator?.tick()]);
          // Keep the schedule lease until both pools drain, even if one fails.
          for (const result of results) if (result.status === 'rejected') throw result.reason;
        },
      });
      const disposeClean = schedule.register({
        id: 'rss/clean_old_seen',
        cron: '0 0 4 * * *',
        description: 'Clean seen records older than 7 days',
        title: '清理 7 天前的 RSS 已读记录', titleI18n: { en: 'Clean RSS seen records older than 7 days' },
        async execute() {
          await cleanOldSeen(runtime);
        },
      });
      context.lifecycle.add(dispose);
      context.lifecycle.add(disposeClean);
    }

    return {
      consoleRpc: createRssConsoleRpc(runtime, { administrator }),
      ...(dataMigration ? { dataMigration } : {}),
      ...(administrator ? { tasks: administrator } : {}),
    };
  },
});
