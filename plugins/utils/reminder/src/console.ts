import {
  createDeliveryTarget,
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type DeliveryTarget,
  type NormalizedPluginConsoleRpcMethod,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import { reminderServiceToken } from './runtime.js';
import { ReminderInputError, type ReminderService } from './service.js';
import { isReminderTimezone } from './timezone.js';
import { ReminderTimeInputError, parseNaturalReminderTime } from './natural-time.js';

function resolveService(
  provided: ReminderService | undefined,
  call: PluginConsoleRpcCall,
): ReminderService {
  if (provided) return provided;
  const runtimeWithUse = call.runtime as { use?: (token: typeof reminderServiceToken) => ReminderService } | undefined;
  const fromRuntime = runtimeWithUse?.use?.(reminderServiceToken);
  if (fromRuntime) return fromRuntime;
  throw new PluginConsoleRpcError('unavailable', '提醒服务尚未就绪');
}

function parseConsoleConversation(raw: unknown): DeliveryTarget {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new PluginConsoleRpcError('invalid_input', '推送会话格式无效，请重新选择');
    }
  }
  try {
    return createDeliveryTarget({ conversation: value as DeliveryTarget });
  } catch {
    throw new PluginConsoleRpcError('invalid_input', '推送会话格式无效，请重新选择');
  }
}

/** Repeat choices of the Console form (`none` = one-off). */
export const REMINDER_REPEAT_MS: Readonly<Record<string, number | null>> = {
  none: null,
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
};

function parseRepeat(raw: unknown): number | null;
function parseRepeat(raw: unknown, keepCustom: true): number | null | undefined;
function parseRepeat(raw: unknown, keepCustom = false): number | null | undefined {
  if (raw === undefined || raw === null || raw === '') return keepCustom ? undefined : null;
  const key = String(raw);
  // `custom` is an interval set in chat that the form cannot show: an edit keeps it.
  if (keepCustom && key === 'custom') return undefined;
  if (!Object.prototype.hasOwnProperty.call(REMINDER_REPEAT_MS, key)) {
    throw new PluginConsoleRpcError('invalid_input', '重复方式无效');
  }
  return REMINDER_REPEAT_MS[key]!;
}

/** `10 分钟后` / `明天 9 点` / `2026-12-21 09:00` / `in 10 minutes`, read in the configured timezone. */
function parseWhen(raw: string, timezone: string): number {
  const now = Date.now();
  // English input (`in 10 minutes`, `tomorrow at 09:00`) reports the English grammar's reason.
  const order = /^[a-z]/iu.test(raw) ? ['en', 'zh-CN'] as const : ['zh-CN', 'en'] as const;
  try {
    return parseNaturalReminderTime(raw, { now, timezone, locale: order[0] }).at;
  } catch (error) {
    try {
      return parseNaturalReminderTime(raw, { now, timezone, locale: order[1] }).at;
    } catch {
      throw new PluginConsoleRpcError('invalid_input', error instanceof Error ? error.message : '时间格式无效');
    }
  }
}

/** Service input errors become form errors instead of internal failures. */
async function asInputError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ReminderInputError || error instanceof ReminderTimeInputError) {
      throw new PluginConsoleRpcError('invalid_input', error.message);
    }
    throw error;
  }
}

export function createReminderConsoleRpc(service?: ReminderService): PluginConsoleRpc {
  const rpc = definePluginConsoleRpc({
    // Day-to-day edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: 'reminder:write', level: 'operate', description: '管理提醒' }],
    status: {
      page: 'index',
      requiredPermissions: ['reminder:read'],
      async handler(_input, call) {
        const svc = resolveService(service, call);
        const snapshot = await svc.getConsoleSnapshot();
        // Administrator reminders live in the Console task center; the page lists them read-only.
        let adminReminders: Record<string, unknown>[] = [];
        try {
          const admin = await svc.administratorTasks.read();
          adminReminders = admin.tasks.map(task => ({
            id: task.id,
            title: task.title,
            conversation: task.target,
            state: task.state,
            nextFireAt: task.nextRunAt ? new Date(task.nextRunAt).toISOString() : '',
            detail: task.detail ?? '',
          }));
        } catch (error) {
          // The personal list still loads; the task center reports the administrator side itself.
          console.warn(`[reminder] administrator reminders unavailable: ${error instanceof Error ? error.message : String(error)}`);
          adminReminders = [];
        }
        return { ...snapshot, adminReminders } as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      create: {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const content =
            typeof input.content === 'string'
              ? input.content.trim()
              : typeof input.text === 'string'
                ? input.text.trim()
                : '';
          if (!content) {
            throw new PluginConsoleRpcError('invalid_input', '请输入提醒内容');
          }
          const when = typeof input.when === 'string' ? input.when.trim() : '';
          const intervalMs = parseRepeat(input.repeat);
          await svc.ready();
          // First reminder made here while no timezone is set: the form names the browser's timezone,
          // so submitting it is the confirmation. It is kept for the chat as well.
          const browserTimezone = typeof input.timezone === 'string' ? input.timezone.trim() : '';
          const adopted = when && svc.timezoneSource === 'default' && isReminderTimezone(browserTimezone) ? browserTimezone : undefined;
          // `minutes` is the older form field, kept for existing callers.
          const rawMinutes =
            input.minutes !== undefined && input.minutes !== null && input.minutes !== ''
              ? Number(input.minutes)
              : 10;
          const minutes =
            Number.isFinite(rawMinutes) && rawMinutes > 0 ? Math.round(rawMinutes) : 10;
          const at = when ? parseWhen(when, adopted ?? svc.timezone) : Date.now() + minutes * 60_000;
          let target: DeliveryTarget;
          let senderId: string;
          if (input.conversation !== undefined && input.conversation !== '') {
            target = parseConsoleConversation(input.conversation);
            senderId = target.id || 'console';
          } else {
            const targetType = input.targetType === 'group' ? 'group' : 'private';
            const targetId =
              typeof input.targetId === 'string' && input.targetId.trim()
                ? input.targetId.trim()
                : 'console';
            const adapter =
              typeof input.adapter === 'string' && input.adapter.trim()
                ? input.adapter.trim()
                : 'sandbox';
            target = createDeliveryTarget({
              conversation: {
                endpoint: { adapter, id: adapter },
                kind: targetType,
                id: targetId,
              },
            });
            senderId = targetId;
          }
          const task = await asInputError(() => svc.add({ senderId, target }, content, at, intervalMs));
          // After the task: a refused one leaves the timezone alone. The task already has its exact time.
          if (adopted) await svc.setTimezone(adopted).catch(() => {});
          return {
            ok: true,
            id: task.id,
            message: `已创建提醒：${content}`,
          };
        },
      },
      'set-timezone': {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const timezone = typeof input.timezone === 'string' ? input.timezone.trim() : '';
          await asInputError(() => svc.setTimezone(timezone));
          return { ok: true, timezone, message: `时区已设为 ${timezone}` };
        },
      },
      update: {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) throw new PluginConsoleRpcError('invalid_input', '请提供提醒 ID');
          const text = typeof input.text === 'string' ? input.text.trim() : '';
          if (!text) throw new PluginConsoleRpcError('invalid_input', '请输入提醒内容');
          const when = typeof input.when === 'string' ? input.when.trim() : '';
          if (!when) throw new PluginConsoleRpcError('invalid_input', '请填写触发时间');
          const current = (await svc.getConsoleSnapshot()).reminders.find(item => item.id === id);
          // The form sends the row's own time back unchanged: keep the exact instant (an imminent
          // or DST-ambiguous wall-clock time would not parse back), so editing only the text works.
          const at = current && when === current.when ? undefined : parseWhen(when, svc.timezone);
          const intervalMs = parseRepeat(input.repeat, true);
          const updated = await asInputError(() => svc.updateById(id, { text, at, intervalMs }));
          if (!updated) throw new PluginConsoleRpcError('conflict', '这条提醒已经触发、取消或不存在，请刷新');
          return { ok: true, id, message: `已更新提醒：${text}` };
        },
      },
      cancel: {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '请提供提醒 ID');
          }
          const cancelled = await svc.cancelById(id);
          return {
            ok: cancelled,
            id,
            message: cancelled ? `提醒 ${id} 已取消` : `提醒 ${id} 不可取消或不存在`,
          };
        },
      },
      delete: {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '请提供提醒 ID');
          }
          const removed = await svc.deleteById(id);
          return {
            ok: removed,
            id,
            message: removed ? `提醒 ${id} 已删除` : `未找到提醒 ${id}`,
          };
        },
      },
      'clear-completed': {
        page: 'index',
        requiredPermissions: ['reminder:write'],
        async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const svc = resolveService(service, call);
          const cleared = await svc.clearCompleted();
          return {
            ok: true,
            cleared,
            message: `已清理 ${cleared} 条已完成提醒记录`,
          };
        },
      },
    },
  });

  const methods = rpc.methods as Map<string, NormalizedPluginConsoleRpcMethod>;
  const origGet = methods.get.bind(methods);
  const origHas = methods.has.bind(methods);
  const normalizeKey = (key: string) => (key === 'clearCompleted' ? 'clear-completed' : key);
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));
  return rpc;
}
