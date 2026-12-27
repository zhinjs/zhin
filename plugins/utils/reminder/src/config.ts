import { Schema } from 'zhin.js';

export const reminderConfig = Schema.object({
  timezone: Schema.string().description('自然时间解析与显示的 IANA 时区，例如 Asia/Shanghai；留空时用提醒页里设的时区，都没设按 UTC').i18n({"zh-CN": {"title": "时区"}, "en": {"title": "Timezone", "description": "IANA timezone for natural times and display, such as Asia/Shanghai. Empty: the one set on the Reminders page, else UTC."}}).effect('reload').fieldLevels(['global']),
  maxTasks: Schema.number().min(1).max(32).step(1).default(20).description('聊天个人提醒活跃任务上限').i18n({"zh-CN": {"title": "聊天提醒上限"}, "en": {"title": "Max chat reminders", "description": "Max active personal chat reminders per instance."}}).effect('reload').fieldLevels(['global']),
  adminMaxTasks: Schema.number().min(1).max(32).step(1).default(20).description('管理员提醒活跃任务上限（与聊天池独立）').i18n({"zh-CN": {"title": "管理员提醒上限"}, "en": {"title": "Max admin reminders", "description": "Max active admin reminders per instance (separate pool)."}}).effect('reload').fieldLevels(['global']),
  maxTasksPerSender: Schema.number().min(1).max(10).step(1).default(10).description('单会话每人任务上限').i18n({"zh-CN": {"title": "每人提醒上限"}, "en": {"title": "Max reminders per sender", "description": "Max tasks per sender per conversation."}}).effect('reload').fieldLevels(['global']),
  batchSize: Schema.number().min(1).max(5).step(1).default(5).description('每次扫描最多投递任务数').i18n({"zh-CN": {"title": "每次投递数"}, "en": {"title": "Batch size", "description": "Max tasks delivered per scan."}}).effect('reload').fieldLevels(['global']),
  missedGraceSeconds: Schema.number().min(5).max(60).step(1).default(15).description('周期任务超时跳过阈值（秒，不补发）').i18n({"zh-CN": {"title": "错过容忍时间（秒）"}, "en": {"title": "Missed-run grace (seconds)", "description": "Skip recurring runs delayed past this (seconds); no backfill."}}).effect('reload').fieldLevels(['global']),
// ADR 0050 / 0055: switch per adapter / account / conversation; quotas and the timezone are instance-wide.
}).featureLevels(['global', 'adapter', 'endpoint', 'conversation']);

export type ReminderConfig = Omit<Schema.Output<typeof reminderConfig>, 'timezone'> & { readonly timezone?: string };

export function assertReminderTimezone(timezone: string): void {
  try {
    if (!timezone || timezone.length > 100 || timezone !== timezone.trim() || /^[+-]/u.test(timezone)) throw new RangeError('Invalid IANA timezone');
    new Intl.DateTimeFormat('zh-CN', { timeZone: timezone }).format(0);
  }
  catch { throw new TypeError(`提醒 timezone 必须是有效的 IANA 时区：${timezone}`); }
}
