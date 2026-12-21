import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import { createDeliveryTarget, decodeTaskTarget, type DeliveryTarget } from 'zhin.js/plugin-runtime';
import { resolveLocale } from 'zhin.js/i18n';
import { BiliApiError, parseUid } from './api.js';
import { subscriptionScope, type ChannelInfo } from './channel.js';
import type { BilibiliRuntime } from './runtime.js';
import { getBiliState, getBiliSubs, parseKinds, wantsLive, type BiliModel, type BiliRow } from './store.js';
import { subscriptionMigrationScope } from './target-migration.js';

export const BILIBILI_CONSOLE_PAGE = 'index';
export const BILIBILI_READ_PERMISSION = 'bilibili:read';
export const BILIBILI_WRITE_PERMISSION = 'bilibili:write';

export interface BilibiliConsoleSubscription {
  /** `uid` + stored target, as JSON; legacy rows without a target get an id that edits refuse. */
  readonly id: string;
  readonly uid: string;
  readonly uname: string;
  /** `all` / `live` / `dynamic`. */
  readonly kinds: string;
  /** Exact destination; null for historical rows that still wait for their target migration. */
  readonly conversation: DeliveryTarget | null;
  readonly place: string;
  /** `ok`, `legacy` (no stored target yet) or `corrupt` (stored target unreadable). */
  readonly targetState: string;
  /** `live` / `replay` / `offline` / `unknown` (not checked yet) / `unwatched` (nobody asks for live pushes). */
  readonly liveState: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface BilibiliConsoleStatus {
  readonly canPush: boolean;
  readonly persistent: boolean;
  readonly watchLive: boolean;
  readonly watchDynamic: boolean;
  /** `on`, `no-outbound` (nothing can be sent) or `off` (live and dynamic both switched off). */
  readonly pushMode: string;
  readonly pollCron: string;
  readonly maxPerChannel: number;
  readonly subscriptionCount: number;
  readonly upCount: number;
  readonly liveCount: number;
  readonly subscriptions: readonly BilibiliConsoleSubscription[];
  /** ISO time of the last successful check, empty before the first one. */
  readonly lastSuccessAt: string;
  readonly lastErrorAt: string;
  readonly lastError: string;
  /** `pending` (never checked), `error` (latest attempt after the last success failed) or `ok`. */
  readonly checkHealth: string;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

function rowTarget(row: BiliRow): { readonly target: DeliveryTarget | null; readonly state: 'ok' | 'legacy' | 'corrupt' } {
  if (row.target_json === undefined || row.target_json === null || row.target_json === '') return { target: null, state: 'legacy' };
  try {
    return { target: decodeTaskTarget(JSON.parse(String(row.target_json)) as Record<string, unknown>), state: 'ok' };
  } catch {
    return { target: null, state: 'corrupt' };
  }
}

function rowId(row: BiliRow): string {
  return JSON.stringify({ uid: str(row.uid), target: row.target_json === undefined ? null : row.target_json });
}

function parseRowId(raw: unknown): { uid: string; targetJson: string } {
  if (typeof raw !== 'string' || !raw) throw new PluginConsoleRpcError('invalid_input', '请指定订阅');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PluginConsoleRpcError('invalid_input', '订阅编号无效，请刷新');
  }
  const record = parsed as { uid?: unknown; target?: unknown };
  if (typeof record?.uid !== 'string' || !record.uid) throw new PluginConsoleRpcError('invalid_input', '订阅编号无效，请刷新');
  if (typeof record.target !== 'string' || !record.target) {
    throw new PluginConsoleRpcError('conflict', '这是旧版订阅，等会话地址迁移完成后才能修改或退订');
  }
  return { uid: record.uid, targetJson: record.target };
}

/** The conversation picker submits a `DeliveryTarget` (as JSON); threads are refused like the chat command does. */
export function consoleChannel(raw: unknown): ChannelInfo {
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
    throw new PluginConsoleRpcError('invalid_input', '暂不支持线程／父频道寻址的订阅，请选主会话');
  }
  if (target.kind !== 'private' && target.kind !== 'group' && target.kind !== 'channel') {
    throw new PluginConsoleRpcError('invalid_input', '只能订阅到私聊、群聊或频道');
  }
  return {
    target,
    adapterName: target.endpoint.adapter,
    endpointKey: target.endpoint.id,
    channelType: target.kind,
    channelId: target.id,
    senderId: '',
  };
}

function kindsInput(raw: unknown): 'all' | 'live' | 'dynamic' {
  const kinds = parseKinds(typeof raw === 'string' && raw ? raw : 'all');
  if (!kinds) throw new PluginConsoleRpcError('invalid_input', '推送内容只能是全部、开播或动态');
  return kinds;
}

function requireSubs(runtime: BilibiliRuntime): BiliModel {
  const Subs = getBiliSubs(runtime.db);
  if (!Subs) throw new PluginConsoleRpcError('unavailable', 'B 站订阅表还没准备好');
  return Subs;
}

function iso(ms: number | undefined): string {
  return ms === undefined || !Number.isFinite(ms) ? '' : new Date(ms).toISOString();
}

export async function buildBilibiliConsoleStatus(runtime: BilibiliRuntime): Promise<BilibiliConsoleStatus> {
  const Subs = requireSubs(runtime);
  const rows = await Subs.select();
  const State = getBiliState(runtime.db);
  const states = State ? await State.select() : [];
  const liveByUid = new Map<string, number>();
  for (const state of states) {
    const raw = state.live_status;
    liveByUid.set(str(state.uid), raw === null || raw === undefined || raw === '' ? -1 : Number(raw));
  }
  // Live status is refreshed only for creators someone wants live pushes for, and only with `live` on.
  const liveWatched = new Set<string>();
  if (runtime.config.live) {
    for (const row of rows) if (wantsLive(row.kinds)) liveWatched.add(str(row.uid));
  }
  const seen = new Set<string>();
  const subscriptions: BilibiliConsoleSubscription[] = [];
  for (const row of rows) {
    const id = rowId(row);
    // Two identical rows (a race between chat and Console) are edited and removed together.
    if (seen.has(id)) continue;
    seen.add(id);
    const uid = str(row.uid);
    const live = liveByUid.get(uid);
    const { target, state } = rowTarget(row);
    subscriptions.push({
      id,
      uid,
      uname: str(row.uname),
      kinds: str(row.kinds) || 'all',
      conversation: target,
      place: `${str(row.adapter_name)} / ${str(row.channel_type)} / ${str(row.channel_id)}`,
      targetState: state,
      liveState: !liveWatched.has(uid)
        ? 'unwatched'
        : live === 1 ? 'live' : live === 2 ? 'replay' : live === undefined || !Number.isFinite(live) || live < 0 ? 'unknown' : 'offline',
      createdBy: str(row.creator_id),
      createdAt: str(row.created_at),
    });
  }
  const uids = new Set(subscriptions.map((row) => row.uid));
  const liveUids = new Set(subscriptions.filter((row) => row.liveState === 'live').map((row) => row.uid));
  const watcher = runtime.watcher;
  return {
    canPush: runtime.outbound !== null,
    persistent: runtime.persistent,
    watchLive: runtime.config.live,
    watchDynamic: runtime.config.dynamic,
    pushMode: !runtime.config.live && !runtime.config.dynamic ? 'off' : runtime.outbound === null ? 'no-outbound' : 'on',
    pollCron: runtime.config.pollCron,
    maxPerChannel: runtime.config.maxPerChannel,
    subscriptionCount: subscriptions.length,
    upCount: uids.size,
    liveCount: liveUids.size,
    subscriptions,
    lastSuccessAt: iso(watcher.lastSuccessAt),
    lastErrorAt: iso(watcher.lastError?.at),
    lastError: watcher.lastError?.message ?? '',
    checkHealth: watcher.lastError && (watcher.lastSuccessAt === undefined || watcher.lastError.at >= watcher.lastSuccessAt)
      ? 'error'
      : watcher.lastSuccessAt === undefined ? 'pending' : 'ok',
  };
}

function inScope<T>(runtime: BilibiliRuntime, channel: Pick<ChannelInfo, 'target' | 'adapterName' | 'endpointKey' | 'channelType' | 'channelId'>, run: () => Promise<T>): Promise<T> {
  if (!runtime.migrationScopes) return run();
  return runtime.migrationScopes.run({
    scope: subscriptionMigrationScope({
      target: channel.target,
      adapterName: channel.adapterName,
      endpointKey: channel.endpointKey,
      channelType: channel.channelType,
      channelId: channel.channelId,
    }),
    run,
  });
}

function channelOfTargetJson(targetJson: string): ChannelInfo {
  let target: DeliveryTarget;
  try {
    target = decodeTaskTarget(JSON.parse(targetJson) as Record<string, unknown>);
  } catch {
    throw new PluginConsoleRpcError('invalid_input', '订阅编号无效，请刷新');
  }
  return {
    target,
    adapterName: target.endpoint.adapter,
    endpointKey: target.endpoint.id,
    channelType: target.kind as ChannelInfo['channelType'],
    channelId: target.id,
    senderId: '',
  };
}

export function createBilibiliConsoleRpc(runtime: BilibiliRuntime): PluginConsoleRpc {
  return definePluginConsoleRpc({
    // Day-to-day subscription edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: BILIBILI_WRITE_PERMISSION, level: 'operate', description: '管理 B 站订阅' }],
    status: {
      page: BILIBILI_CONSOLE_PAGE,
      requiredPermissions: [BILIBILI_READ_PERMISSION],
      async handler(_input: PluginConsoleRpcInput, _call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        return await buildBilibiliConsoleStatus(runtime) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      subscribe: {
        page: BILIBILI_CONSOLE_PAGE,
        requiredPermissions: [BILIBILI_WRITE_PERMISSION],
        async handler(input) {
          const Subs = requireSubs(runtime);
          const uid = parseUid(str(input.uid));
          if (!uid) throw new PluginConsoleRpcError('invalid_input', '请填写 UP 主的 UID 或空间链接');
          const kinds = kindsInput(input.kinds);
          const channel = consoleChannel(input.conversation);
          const locale = resolveLocale(typeof input.locale === 'string' && input.locale ? input.locale : undefined);
          return await inScope(runtime, channel, async () => {
            const scope = subscriptionScope(channel);
            const existing = await Subs.select().where({ uid, ...scope });
            if (existing.length > 0) {
              await Subs.update({ kinds, locale }).where({ uid, ...scope });
              return { ok: true, created: false, uname: str(existing[0]!.uname) || uid };
            }
            const current = await Subs.select().where(scope);
            if (current.length >= runtime.config.maxPerChannel) {
              throw new PluginConsoleRpcError('conflict', `这个会话已经订阅了 ${runtime.config.maxPerChannel} 个 UP 主，到上限了`);
            }
            let uname = '';
            try {
              uname = (await runtime.client.getUserCard(uid)).name;
            } catch (error) {
              if (error instanceof BiliApiError && error.kind === 'not_found') {
                throw new PluginConsoleRpcError('not_found', `找不到 UID 为 ${uid} 的 UP 主`);
              }
              // The name is cosmetic; subscribe anyway and let the watcher fill gaps.
            }
            await Subs.insert({
              uid,
              uname,
              kinds,
              ...scope,
              creator_id: 'console',
              locale,
              created_at: new Date().toISOString(),
            });
            await runtime.watcher.baseline(uid).catch(() => undefined);
            return { ok: true, created: true, uname: uname || uid };
          });
        },
      },
      update: {
        page: BILIBILI_CONSOLE_PAGE,
        requiredPermissions: [BILIBILI_WRITE_PERMISSION],
        async handler(input) {
          const Subs = requireSubs(runtime);
          const { uid, targetJson } = parseRowId(input.id);
          const kinds = kindsInput(input.kinds);
          const channel = channelOfTargetJson(targetJson);
          return await inScope(runtime, channel, async () => {
            const where = { uid, target_json: targetJson };
            const existing = await Subs.select().where(where);
            if (existing.length === 0) throw new PluginConsoleRpcError('not_found', '这个订阅已经不在了，请刷新');
            await Subs.update({ kinds }).where(where);
            return { ok: true };
          });
        },
      },
      unsubscribe: {
        page: BILIBILI_CONSOLE_PAGE,
        requiredPermissions: [BILIBILI_WRITE_PERMISSION],
        async handler(input) {
          const Subs = requireSubs(runtime);
          const { uid, targetJson } = parseRowId(input.id);
          const channel = channelOfTargetJson(targetJson);
          return await inScope(runtime, channel, async () => {
            const where = { uid, target_json: targetJson };
            const existing = await Subs.select().where(where);
            if (existing.length === 0) throw new PluginConsoleRpcError('not_found', '这个订阅已经不在了，请刷新');
            await Subs.delete().where(where);
            // Drop the watcher cursor and backoff once nobody watches this UP any more (as `bili unsub` does).
            const remaining = await Subs.select().where({ uid });
            if (remaining.length === 0) {
              await getBiliState(runtime.db)?.delete().where({ uid });
              runtime.watcher.forget(uid);
            }
            return { ok: true };
          });
        },
      },
    },
  });
}
