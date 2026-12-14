import { Schema } from 'zhin.js';

export const DEFAULT_ANSWERS_CONFIG = Object.freeze({
  dailyStable: false,
  timezone: 'Asia/Shanghai',
  quizTimeoutSeconds: 120,
  enableDrivingQuiz: true,
});

/** Authoring declaration; scripts/sync-plugin-config-schemas.mjs generates the packaged schema.json for Runtime and Console. */
export const answersConfig = Schema.object({
  dailyStable: Schema.boolean().default(DEFAULT_ANSWERS_CONFIG.dailyStable).description('同一人同日问同一问题返回相同答案').i18n({"zh-CN": {"title": "每日答案固定"}, "en": {"title": "Stable daily answers", "description": "Same answer per user/question each day."}}).effect('reload'),
  timezone: Schema.string().default(DEFAULT_ANSWERS_CONFIG.timezone).description('判定同日的 IANA 时区').i18n({"zh-CN": {"title": "时区"}, "en": {"title": "Timezone", "description": "IANA timezone for dailyStable."}}).effect('reload'),
  quizTimeoutSeconds: Schema.number().min(15).max(600).step(1).default(DEFAULT_ANSWERS_CONFIG.quizTimeoutSeconds).description('答题超时时间（秒）').i18n({"zh-CN": {"title": "答题超时（秒）"}, "en": {"title": "Quiz timeout (seconds)", "description": "Quiz answer timeout (seconds)."}}).effect('reload'),
  enableDrivingQuiz: Schema.boolean().default(DEFAULT_ANSWERS_CONFIG.enableDrivingQuiz).description('启用科目一交规小测').i18n({"zh-CN": {"title": "启用科目一小测"}, "en": {"title": "Enable driving quiz", "description": "Enable driving-theory quiz."}}).effect('reload'),
}).featureLevels(['global', 'adapter', 'endpoint', 'conversation'], {
  // ADR 0055: quiz fields can differ per group in the Console (timezone per adapter / account only); group admins may tune the quiz in chat.
  conversationFields: ['dailyStable', 'quizTimeoutSeconds', 'enableDrivingQuiz'],
  selfServiceFields: ['quizTimeoutSeconds', 'enableDrivingQuiz'],
});

export type AnswersConfig = Schema.Output<typeof answersConfig>;

/** Missing fields fall back to defaults so commands stay usable when Runtime passes a partial view. */
export function resolveAnswersConfig(config: Partial<AnswersConfig> | undefined): AnswersConfig {
  return { ...DEFAULT_ANSWERS_CONFIG, ...(config ?? {}) } as AnswersConfig;
}
