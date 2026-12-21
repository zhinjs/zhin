import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type NormalizedPluginConsoleRpcMethod,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import { createDeliveryTarget, type DeliveryTarget } from 'zhin.js/plugin-runtime';
import { subscriptionScope, type ChannelInfo } from './channel.js';
import { getRssSubs, listAllSubscriptions } from './db-store.js';
import { subscriptionMigrationScope } from './target-migration.js';
import { checkSubscriptions, cleanOldSeen, healthErrorText, markItemsSeen, pollAllFeeds } from './poll.js';
import { rssRuntimeToken, type RssRuntime } from './runtime.js';
import { fetchFeed } from './feed.js';
import type { PluginTaskProvider } from 'zhin.js/plugin-runtime';

/** Rows the status RPC returns; `subscriptionCount` is the full count. */
export const RSS_CONSOLE_ROW_LIMIT = 100;

export interface RssConsoleRpcOptions {
  /** Administrator subscriptions (managed in the task center), listed read-only on the page. */
  readonly administrator?: Pick<PluginTaskProvider, 'read'>;
  /** Feed loader used to check a URL before subscribing; tests replace it. */
  readonly loadFeed?: typeof fetchFeed;
}

/** One subscription's health: the latest fetch of its feed, then the latest delivery to it. */
function subscriptionHealth(runtime: RssRuntime, id: string, url: string) {
  const feed = runtime.health?.feeds.get(url);
  const delivery = runtime.health?.deliveries.get(id);
  const health = feed?.error ? 'failed' : delivery?.error ? 'undelivered' : feed ? 'ok' : 'pending';
  return {
    health,
    lastCheckAt: feed ? new Date(feed.checkedAt).toISOString() : '',
    latestTitle: feed?.latest?.title ?? '',
    latestLink: feed?.latest?.link ?? '',
    lastError: feed?.error ?? delivery?.error ?? '',
  };
}

function rowId(input: PluginConsoleRpcInput): string {
  const id = typeof input.id === 'string' || typeof input.id === 'number' ? String(input.id).trim() : '';
  if (!id) throw new PluginConsoleRpcError('invalid_input', '请指定要操作的订阅');
  return id;
}

type RssRuntimeLookup = {
  readonly use?: (token: typeof rssRuntimeToken) => RssRuntime | undefined;
};

function sanitizeFeedUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * The Console page's conversation picker submits the chosen `DeliveryTarget` (as JSON). Thread and
 * parent-channel addresses are rejected, like the chat command does.
 */
export function consoleSubscriptionTarget(raw: unknown): DeliveryTarget {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new PluginConsoleRpcError('invalid_input', '推送会话格式无效，请重新选择');
    }
  }
  let target: DeliveryTarget;
  try {
    target = createDeliveryTarget({ conversation: value as DeliveryTarget });
  } catch {
    throw new PluginConsoleRpcError('invalid_input', '推送会话格式无效，请重新选择');
  }
  if (target.parent !== undefined || target.threadId !== undefined) {
    throw new PluginConsoleRpcError('invalid_input', '暂不支持线程／父频道寻址的订阅');
  }
  return target;
}

function resolveRssRuntime(call: PluginConsoleRpcCall, fallback?: RssRuntime): RssRuntime {
  const runtime = (call.runtime as RssRuntimeLookup | undefined)?.use?.(rssRuntimeToken) ?? fallback;
  if (!runtime) {
    throw new PluginConsoleRpcError('unavailable', 'RSS runtime is not initialized');
  }
  return runtime;
}

export function createRssConsoleRpc(defaultRuntime?: RssRuntime, options: RssConsoleRpcOptions = {}): PluginConsoleRpc {
  const loadFeed = options.loadFeed ?? fetchFeed;
  const rpc = definePluginConsoleRpc({
    // Day-to-day edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: 'rss:write', level: 'operate', description: '编辑订阅' }],
    status: {
      page: 'index',
      requiredPermissions: ['rss:read'],
      async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        const runtime = resolveRssRuntime(call, defaultRuntime);
        const allSubscriptions = await listAllSubscriptions(runtime.db);
        const rows = allSubscriptions.map((sub) => ({
          ...sub,
          url: sanitizeFeedUrl(sub.url),
          // Rows without an exact target (older Console rows) show their stored address as text.
          conversation: sub.conversation ?? `${sub.channelType}:${sub.channelId}`,
          ...subscriptionHealth(runtime, sub.id, sub.url),
        }));
        let adminSubscriptions: Record<string, unknown>[] = [];
        if (options.administrator) {
          try {
            const snapshot = await options.administrator.read({ locale: runtime.locale });
            adminSubscriptions = snapshot.tasks.map((task) => ({
              id: task.id,
              url: sanitizeFeedUrl(String(task.parameters.url ?? '')),
              conversation: task.target,
              state: task.state,
              lastRunAt: task.lastRunAt ? new Date(task.lastRunAt).toISOString() : '',
              detail: task.detail ?? '',
            }));
          } catch {
            // A stopped or unavailable task pool leaves the list empty; the task center reports it.
          }
        }
        return {
          subscriptionCount: allSubscriptions.length,
          failedCount: rows.filter((row) => row.health === 'failed' || row.health === 'undelivered').length,
          pollCron: runtime.config.pollCron,
          maxItemsPerPoll: runtime.config.maxItemsPerPoll ?? runtime.config.maxItems,
          fetchTimeoutMs: runtime.config.fetchTimeoutMs ?? runtime.config.timeout,
          subscriptions: rows.slice(0, RSS_CONSOLE_ROW_LIMIT),
          adminSubscriptions,
        } as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      'add-subscription': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          const url = typeof input.url === 'string' ? input.url.trim() : '';
          let parsedUrl: URL;
          try {
            parsedUrl = new URL(url);
            if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
              throw new Error('invalid protocol');
            }
          } catch {
            throw new PluginConsoleRpcError('invalid_input', '请提供有效的 HTTP/HTTPS RSS 订阅源 URL');
          }
          const Subs = getRssSubs(runtime.db);
          if (!Subs) {
            throw new PluginConsoleRpcError('unavailable', 'RSS 订阅表尚未初始化');
          }
          if (input.conversation !== undefined && input.conversation !== '') {
            const target = consoleSubscriptionTarget(input.conversation);
            // Read the feed first, like the chat command: a wrong address fails here instead of at
            // the next poll, and today's items become the baseline instead of a flood of old posts.
            let feed: Awaited<ReturnType<typeof fetchFeed>>;
            try {
              feed = await loadFeed(url, runtime.config);
            } catch (error) {
              throw new PluginConsoleRpcError('invalid_input', `无法读取这个订阅源：${healthErrorText(error)}。请确认它是 RSS / Atom 地址`);
            }
            const title = typeof input.title === 'string' && input.title.trim()
              ? input.title.trim()
              : feed.title.trim() || parsedUrl.hostname;
            const channel: ChannelInfo = {
              target,
              adapterName: target.endpoint.adapter,
              endpointKey: target.endpoint.id,
              channelType: target.kind,
              channelId: target.id,
              senderId: 'console',
              senderName: 'Console',
            };
            const run = async (): Promise<PluginConsoleRpcJson> => {
              const existing = await Subs.select().where({ url, ...subscriptionScope(channel) });
              if (existing.length > 0) {
                throw new PluginConsoleRpcError('conflict', '该会话已订阅此 RSS 源');
              }
              const inConversation = await Subs.select().where({ ...subscriptionScope(channel) });
              if (inConversation.length >= runtime.config.maxPerGroup) {
                throw new PluginConsoleRpcError('conflict', `这个会话已有 ${runtime.config.maxPerGroup} 个订阅，达到上限（maxPerGroup）`);
              }
              // Baseline only a feed nobody follows yet: existing subscribers still wait for the items
              // published since the last poll.
              const followers = await Subs.select().where({ url });
              if (followers.length === 0) await markItemsSeen(runtime, url, feed.items);
              const newest = feed.items[0];
              runtime.health?.feeds.set(url, {
                checkedAt: Date.now(),
                ...(newest ? { latest: { title: newest.title, link: newest.link } } : {}),
              });
              await Subs.insert({
                url,
                feed_title: title,
                ...subscriptionScope(channel),
                creator_id: 'console',
                creator_name: 'Console',
                created_at: new Date().toISOString(),
                locale: runtime.locale ?? 'zh-CN',
              });
              return {
                ok: true,
                url,
                title,
                conversation: target as unknown as PluginConsoleRpcJson,
                message: `已添加 RSS 订阅：${title} (${url})`,
              };
            };
            return runtime.migrationScopes
              ? runtime.migrationScopes.run({
                  scope: subscriptionMigrationScope({ target, adapterName: channel.adapterName,
                    endpointKey: channel.endpointKey, channelType: channel.channelType, channelId: channel.channelId }),
                  run,
                })
              : run();
          }
          const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : parsedUrl.hostname;
          // Legacy manual fields (platform + target id, no account): kept for existing callers.
          const adapter =
            typeof input.adapter === 'string' && input.adapter.trim()
              ? input.adapter.trim()
              : 'sandbox';
          const targetType = input.targetType === 'private' ? 'private' : 'group';
          const targetId =
            typeof input.targetId === 'string' && input.targetId.trim()
              ? input.targetId.trim()
              : 'console';
          await Subs.insert({
            url,
            feed_title: title,
            adapter_name: adapter,
            endpoint_id: adapter,
            channel_type: targetType,
            channel_id: targetId,
            creator_id: 'console',
            creator_name: 'Console',
            created_at: new Date().toISOString(),
          });
          return {
            ok: true,
            url,
            title,
            adapter,
            targetType,
            targetId,
            message: `已添加 RSS 订阅：${title} (${url})`,
          };
        },
      },
      'remove-subscription': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          const url = typeof input.url === 'string' ? input.url.trim() : '';
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!url && !id) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要移除的 RSS 订阅 URL 或 ID');
          }
          const Subs = getRssSubs(runtime.db);
          if (!Subs) {
            throw new PluginConsoleRpcError('unavailable', 'RSS 订阅表尚未初始化');
          }
          const removed = url ? await Subs.select().where({ url }) : await Subs.select().where({ id });
          if (url) {
            await Subs.delete().where({ url });
          } else {
            await Subs.delete().where({ id });
          }
          // Forget health for the removed rows, and for feeds nobody follows any more.
          for (const sub of removed) {
            runtime.health?.deliveries.delete(String(sub.id));
            const feedUrl = String(sub.url ?? '');
            if (feedUrl && (await Subs.select().where({ url: feedUrl })).length === 0) runtime.health?.feeds.delete(feedUrl);
          }
          return {
            ok: true,
            url: url || id,
            message: `已移除 RSS 订阅：${url || id}`,
          };
        },
      },
      'update-subscription': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          const id = rowId(input);
          const Subs = getRssSubs(runtime.db);
          if (!Subs) throw new PluginConsoleRpcError('unavailable', 'RSS 订阅表尚未初始化');
          const [row] = await Subs.select().where({ id });
          if (!row) throw new PluginConsoleRpcError('not_found', '这条订阅已不存在，请刷新');
          const url = String(row.url ?? '');
          const title = typeof input.feedTitle === 'string' ? input.feedTitle.trim() : '';
          if (!title) throw new PluginConsoleRpcError('invalid_input', '名称不能为空');
          const patch: Record<string, unknown> = { feed_title: title };
          let scope: Parameters<typeof subscriptionMigrationScope>[0] | undefined;
          // An empty picker or the row's own legacy address (`group:123`, as the page shows it) keeps
          // the destination; anything else must parse as a conversation.
          const rawTarget = input.conversation;
          const legacyAddress = `${String(row.channel_type ?? '')}:${String(row.channel_id ?? '')}`;
          const keep = rawTarget === undefined || rawTarget === null
            || (typeof rawTarget === 'string' && (rawTarget.trim() === '' || rawTarget.trim() === legacyAddress));
          const pickedTarget = keep ? undefined : rawTarget;
          if (pickedTarget !== undefined) {
            const target = consoleSubscriptionTarget(pickedTarget);
            const channel: ChannelInfo = {
              target,
              adapterName: target.endpoint.adapter,
              endpointKey: target.endpoint.id,
              channelType: target.kind,
              channelId: target.id,
              senderId: 'console',
              senderName: 'Console',
            };
            const nextScope = subscriptionScope(channel);
            if (nextScope.target_json !== row.target_json) {
              if (!row.target_json) {
                // Legacy rows belong to a historical scope that is still awaiting the target migration.
                throw new PluginConsoleRpcError('conflict', '这条旧版订阅还没完成数据迁移，暂时不能换会话；可以先退订再重新添加');
              }
              const clash = await Subs.select().where({ url, ...nextScope });
              if (clash.some((other) => String(other.id) !== id)) {
                throw new PluginConsoleRpcError('conflict', '目标会话已订阅此 RSS 源');
              }
              Object.assign(patch, nextScope);
              scope = { target, adapterName: channel.adapterName, endpointKey: channel.endpointKey,
                channelType: channel.channelType, channelId: channel.channelId };
            }
          }
          const run = async () => { await Subs.update(patch).where({ id }); };
          if (scope && runtime.migrationScopes) await runtime.migrationScopes.run({ scope: subscriptionMigrationScope(scope), run });
          else await run();
          runtime.health?.deliveries.delete(id);
          return { ok: true, id, message: `已更新订阅：${title}` };
        },
      },
      'check-subscription': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          const id = rowId(input);
          const Subs = getRssSubs(runtime.db);
          if (!Subs) throw new PluginConsoleRpcError('unavailable', 'RSS 订阅表尚未初始化');
          const [row] = await Subs.select().where({ id });
          if (!row) throw new PluginConsoleRpcError('not_found', '这条订阅已不存在，请刷新');
          const url = String(row.url ?? '');
          // New items go to every subscriber of this feed, as a scheduled poll would send them.
          const result = await checkSubscriptions(runtime, { urls: [url], locale: runtime.locale });
          const error = runtime.health?.feeds.get(url)?.error;
          if (error) throw new PluginConsoleRpcError('unavailable', `抓取失败：${error}`);
          return {
            ok: true,
            totalNew: result.totalNew,
            pushed: result.pushed,
            message: result.totalNew > 0 ? `发现 ${result.totalNew} 条新内容，已推送 ${result.pushed} 次` : '检查完成，没有新内容',
          };
        },
      },
      'poll-now': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          const startedAt = Date.now();
          const result = await pollAllFeeds(runtime);
          const failed = [...(runtime.health?.feeds.values() ?? [])].filter((feed) => feed.error && feed.checkedAt >= startedAt).length;
          return {
            ok: true,
            polledAt: Date.now(),
            totalNew: result.totalNew,
            pushed: result.pushed,
            message: `轮询完成：${result.totalNew} 条新内容，推送 ${result.pushed} 次${failed ? `，${failed} 个源抓取失败` : ''}`,
          };
        },
      },
      'clean-seen': {
        page: 'index',
        requiredPermissions: ['rss:write'],
        async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRssRuntime(call, defaultRuntime);
          await cleanOldSeen(runtime);
          return { ok: true, cleanedAt: Date.now() };
        },
      },
    },
  });

  const methods = rpc.methods as Map<string, NormalizedPluginConsoleRpcMethod>;
  const origGet = methods.get.bind(methods);
  const origHas = methods.has.bind(methods);
  const normalizeKey = (key: string) =>
    key === 'pollNow'
      ? 'poll-now'
      : key === 'cleanSeen'
        ? 'clean-seen'
        : key === 'addSubscription'
          ? 'add-subscription'
          : key === 'removeSubscription'
            ? 'remove-subscription'
            : key === 'updateSubscription'
              ? 'update-subscription'
              : key === 'checkSubscription'
                ? 'check-subscription'
                : key;
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));
  return rpc;
}
