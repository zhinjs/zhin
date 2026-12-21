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
import { resolveLocale } from 'zhin.js/i18n';
import { MAX_REGIONS_PER_SUBSCRIPTION } from './config.js';
import { EarthquakeUnavailableError, type EarthquakeService } from './service.js';
import { SubscriptionLimitError, subscriptionKey, type EarthquakeSubscription } from './subscriptions.js';

export const EARTHQUAKE_CONSOLE_PAGE = 'index';
export const EARTHQUAKE_READ_PERMISSION = 'earthquake:read';
export const EARTHQUAKE_WRITE_PERMISSION = 'earthquake:write';

export interface EarthquakeConsoleSubscription {
  readonly id: string;
  /** Exact destination; null for historical rows that still wait for their target migration. */
  readonly conversation: DeliveryTarget | null;
  /** Fallback text when there is no exact destination. */
  readonly place: string;
  readonly minMagnitude: number;
  /** Region keywords joined with spaces; empty means worldwide. */
  readonly regions: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface EarthquakeConsoleSource {
  readonly id: string;
  readonly label: string;
  /** `ok` / `cooling` (skipped after failures) / `failing` / `pending` (not fetched yet). */
  readonly state: string;
  readonly consecutiveFailures: number;
  readonly lastSuccessAt: string;
  readonly lastError: string;
}

export interface EarthquakeConsoleStatus {
  readonly canPush: boolean;
  readonly pollCron: string;
  readonly timezone: string;
  readonly defaultMinMagnitude: number;
  readonly maxSubscriptions: number;
  readonly subscriptionCount: number;
  readonly subscriptions: readonly EarthquakeConsoleSubscription[];
  readonly sourceAttention: number;
  readonly sources: readonly EarthquakeConsoleSource[];
  /** ISO time of the last poll, empty before the first one. */
  readonly lastPollAt: string;
  /** `ok` / `failed`, empty before the first poll. */
  readonly lastPollStatus: string;
  /** Null before the first poll. */
  readonly lastPollNewEvents: number | null;
  readonly lastPollPushed: number | null;
  readonly lastPollFailedPushes: number | null;
  readonly lastPollError: string;
}

function resolveService(provided: EarthquakeService | undefined, _call: PluginConsoleRpcCall): EarthquakeService {
  if (!provided) throw new PluginConsoleRpcError('unavailable', '地震速报服务尚未就绪');
  return provided;
}

const LEGACY_MESSAGE = '这是旧版订阅，等会话地址迁移完成后才能修改或退订';

/** The conversation picker submits a `DeliveryTarget` (as JSON); threads are refused like the chat command does. */
export function consoleConversationTarget(raw: unknown): DeliveryTarget {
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
    throw new PluginConsoleRpcError('invalid_input', '暂不支持在话题／子频道内订阅，请选主会话');
  }
  if (target.kind !== 'private' && target.kind !== 'group' && target.kind !== 'channel') {
    throw new PluginConsoleRpcError('invalid_input', '只能订阅到私聊、群聊或频道');
  }
  return target;
}

/** Accepts a number or numeric text from 0 to 10, rounded to one decimal; empty falls back. */
export function consoleMagnitude(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(/^m/iu, '').replace(/级$/u, ''));
  if (!Number.isFinite(value) || value < 0 || value > 10) {
    throw new PluginConsoleRpcError('invalid_input', '最小震级要在 0 到 10 之间');
  }
  return Math.round(value * 10) / 10;
}

/** Region keywords separated by spaces, commas or 、; empty means worldwide. */
export function consoleRegions(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'string') throw new PluginConsoleRpcError('invalid_input', '地区关键词格式无效');
  const regions: string[] = [];
  for (const token of raw.split(/[\s,，、;；]+/u)) {
    const region = token.trim();
    if (!region) continue;
    if (region.length > 20) throw new PluginConsoleRpcError('invalid_input', `地区关键词过长：${region.slice(0, 20)}…`);
    if (!regions.includes(region)) regions.push(region);
  }
  if (regions.length > MAX_REGIONS_PER_SUBSCRIPTION) {
    throw new PluginConsoleRpcError('invalid_input', `最多设置 ${MAX_REGIONS_PER_SUBSCRIPTION} 个地区关键词`);
  }
  return regions;
}

function iso(ms: number | undefined): string {
  return ms === undefined || !Number.isFinite(ms) ? '' : new Date(ms).toISOString();
}

function toRow(subscription: EarthquakeSubscription): EarthquakeConsoleSubscription {
  return {
    id: subscriptionKey(subscription),
    conversation: subscription.target ?? null,
    place: `${subscription.adapter} / ${subscription.conversationKind} / ${subscription.conversationId}`,
    minMagnitude: subscription.minMagnitude,
    regions: subscription.regions.join(' '),
    createdBy: subscription.createdBy,
    createdAt: subscription.createdAt,
  };
}

export async function buildEarthquakeConsoleStatus(service: EarthquakeService): Promise<EarthquakeConsoleStatus> {
  const subscriptions = (await service.store.list()).map(toRow);
  const sources = service.health().map((health): EarthquakeConsoleSource => {
    const state = health.coolingDownUntil > 0
      ? 'cooling'
      : health.consecutiveFailures > 0
        ? 'failing'
        : health.lastSuccessAt === undefined
          ? 'pending'
          : 'ok';
    return {
      id: health.id,
      label: health.label,
      state,
      consecutiveFailures: health.consecutiveFailures,
      lastSuccessAt: iso(health.lastSuccessAt),
      lastError: health.lastError ?? '',
    };
  });
  const lastPoll = service.lastPoll;
  return {
    canPush: service.canPush,
    pollCron: service.config.pollCron,
    timezone: service.config.timezone,
    defaultMinMagnitude: service.config.defaultMinMagnitude,
    maxSubscriptions: service.config.maxSubscriptions,
    subscriptionCount: subscriptions.length,
    subscriptions,
    sourceAttention: sources.filter((source) => source.state === 'cooling' || source.state === 'failing').length,
    sources,
    lastPollAt: iso(lastPoll?.at),
    lastPollStatus: lastPoll?.status ?? '',
    lastPollNewEvents: lastPoll?.newEvents ?? null,
    lastPollPushed: lastPoll?.pushed ?? null,
    lastPollFailedPushes: lastPoll?.failedPushes ?? null,
    lastPollError: lastPoll?.error ?? '',
  };
}

function formatEventTime(ms: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

function hoursInput(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 24;
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(value) || value < 1 || value > 168) {
    throw new PluginConsoleRpcError('invalid_input', '时间范围要在 1 到 168 小时之间');
  }
  return value;
}

export function createEarthquakeConsoleRpc(service?: EarthquakeService): PluginConsoleRpc {
  const rpc = definePluginConsoleRpc({
    // Day-to-day subscription edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: EARTHQUAKE_WRITE_PERMISSION, level: 'operate', description: '管理地震速报订阅' }],
    status: {
      page: EARTHQUAKE_CONSOLE_PAGE,
      requiredPermissions: [EARTHQUAKE_READ_PERMISSION],
      async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        return await buildEarthquakeConsoleStatus(resolveService(service, call)) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      subscribe: {
        page: EARTHQUAKE_CONSOLE_PAGE,
        requiredPermissions: [EARTHQUAKE_WRITE_PERMISSION],
        async handler(input, call) {
          const svc = resolveService(service, call);
          const target = consoleConversationTarget(input.conversation);
          const minMagnitude = consoleMagnitude(input.minMagnitude, svc.config.defaultMinMagnitude);
          const regions = consoleRegions(input.regions);
          const locale = resolveLocale(typeof input.locale === 'string' && input.locale ? input.locale : undefined);
          try {
            const { created } = await svc.store.upsert({
              locale,
              target,
              adapter: target.endpoint.adapter,
              endpointKey: target.endpoint.id,
              conversationKind: target.kind as EarthquakeSubscription['conversationKind'],
              conversationId: target.id,
              minMagnitude,
              regions,
              createdBy: 'console',
              createdAt: new Date().toISOString(),
            });
            return { ok: true, created };
          } catch (error) {
            if (error instanceof SubscriptionLimitError) {
              throw new PluginConsoleRpcError('conflict', `订阅总数已达上限（${error.limit}），可在插件配置里调大 maxSubscriptions`);
            }
            throw error;
          }
        },
      },
      update: {
        page: EARTHQUAKE_CONSOLE_PAGE,
        requiredPermissions: [EARTHQUAKE_WRITE_PERMISSION],
        async handler(input, call) {
          const svc = resolveService(service, call);
          const id = typeof input.id === 'string' ? input.id : '';
          if (!id) throw new PluginConsoleRpcError('invalid_input', '请指定要修改的订阅');
          const current = await svc.store.get(id);
          if (!current) throw new PluginConsoleRpcError('not_found', '这个订阅已经不在了，请刷新');
          if (!current.target) throw new PluginConsoleRpcError('conflict', LEGACY_MESSAGE);
          const minMagnitude = consoleMagnitude(input.minMagnitude, current.minMagnitude);
          const regions = input.regions === undefined ? [...current.regions] : consoleRegions(input.regions);
          // Written in one serialized step: an unsubscribe that lands in between is not undone.
          const updated = await svc.store.updateExisting(id, { minMagnitude, regions });
          if (!updated) throw new PluginConsoleRpcError('not_found', '这个订阅已经不在了，请刷新');
          return { ok: true };
        },
      },
      unsubscribe: {
        page: EARTHQUAKE_CONSOLE_PAGE,
        requiredPermissions: [EARTHQUAKE_WRITE_PERMISSION],
        async handler(input, call) {
          const svc = resolveService(service, call);
          const id = typeof input.id === 'string' ? input.id : '';
          if (!id) throw new PluginConsoleRpcError('invalid_input', '请指定要取消的订阅');
          const current = await svc.store.get(id);
          if (current && !current.target) throw new PluginConsoleRpcError('conflict', LEGACY_MESSAGE);
          const removed = await svc.store.remove(id);
          if (!removed) throw new PluginConsoleRpcError('not_found', '这个订阅已经不在了，请刷新');
          return { ok: true };
        },
      },
      recent: {
        page: EARTHQUAKE_CONSOLE_PAGE,
        requiredPermissions: [EARTHQUAKE_READ_PERMISSION],
        async handler(input, call) {
          const svc = resolveService(service, call);
          const hours = hoursInput(input.hours);
          const minMagnitude = consoleMagnitude(input.minMagnitude, svc.config.defaultMinMagnitude);
          const regions = consoleRegions(input.regions);
          let result;
          try {
            result = await svc.queryRecent({ hours, limit: 10, minMagnitude, regions });
          } catch (error) {
            if (error instanceof EarthquakeUnavailableError) {
              throw new PluginConsoleRpcError('unavailable', '暂时连不上地震数据源，请稍后再试');
            }
            throw error;
          }
          const lines = result.events.map((event) => {
            const report = event.primary;
            const depth = report.depthKm === undefined ? '' : ` · ${Math.round(report.depthKm)} km`;
            return `${formatEventTime(report.time, svc.config.timezone)}  M${report.magnitude.toFixed(1)}  ${report.location}${depth}`;
          });
          return {
            ok: true,
            total: result.total,
            shown: result.events.length,
            stale: result.stale,
            list: lines.length > 0 ? lines.join('\n') : '—',
          };
        },
      },
    },
  });
  return rpc as PluginConsoleRpc & { methods: Map<string, NormalizedPluginConsoleRpcMethod> };
}
