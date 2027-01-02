import { Schema } from "zhin.js";

export const calendarConfig = Schema.object({
  provider: Schema.union([
    Schema.const("none"),
    Schema.const("caldav"),
    Schema.const("google"),
    Schema.const("microsoft"),
  ])
    .default("none")
    .description("日历后端（none 为未启用）").i18n({"zh-CN": {"title": "日历后端"}, "en": {"title": "Calendar backend", "description": "Calendar backend (none disables)."}})
    .effect("reload")
    .fieldLevels(["global"]),
  timezone: Schema.string()
    .default("Asia/Manila")
    .description("显示与解析用的 IANA 时区").i18n({"zh-CN": {"title": "时区"}, "en": {"title": "Timezone", "description": "IANA timezone for display and parsing."}})
    .effect("reload")
    .fieldLevels(["global"]),
  work_day_start: Schema.string().default("09:00").i18n({"zh-CN": {"title": "工作日开始时间", "description": "每日开始时间（HH:MM）"}, "en": {"title": "Workday start", "description": "Daily start time (HH:MM)."}}).effect("reload").fieldLevels(["global"]),
  work_day_end: Schema.string().default("18:00").i18n({"zh-CN": {"title": "工作日结束时间", "description": "每日结束时间（HH:MM）"}, "en": {"title": "Workday end", "description": "Daily end time (HH:MM)."}}).effect("reload").fieldLevels(["global"]),
  oauth_redirect_base_url: Schema.string()
    .default("")
    .description(
      "OAuth 回调基础地址（留空用本机地址）"
    ).i18n({"zh-CN": {"title": "授权回调地址"}, "en": {"title": "OAuth redirect base URL", "description": "External base URL for OAuth callbacks (defaults to local HTTP host)."}})
    .effect("reload")
    .fieldLevels(["global"]),
  oauth_callback_path: Schema.string()
    .default("/calendar/oauth/callback")
    .description(
      "OAuth 回调路径"
    ).i18n({"zh-CN": {"title": "授权回调路径"}, "en": {"title": "OAuth callback path", "description": "OAuth callback route path."}})
    .effect("reload")
    .fieldLevels(["global"]),
  caldav: Schema.object({
    enabled: Schema.boolean().default(false).i18n({"zh-CN": {"title": "启用 CalDAV"}, "en": {"title": "Enable CalDAV"}}),
    calendar_url: Schema.string()
      .default("")
      .description("CalDAV 日历 URL").i18n({"zh-CN": {"title": "日历地址"}, "en": {"title": "Calendar URL", "description": "CalDAV calendar URL."}})
      .effect("reload"),
    username: Schema.string().default("").i18n({"zh-CN": {"title": "用户名"}, "en": {"title": "Username"}}).effect("reload"),
    password: Schema.string().default("").i18n({"zh-CN": {"title": "密码", "description": "建议用环境变量引用"}, "en": {"title": "Password", "description": "Prefer an env var reference."}}).effect("reload"),
  }).i18n({"zh-CN": {"title": "CalDAV"}, "en": {"title": "CalDAV"}}).fieldLevels(["global"]),
  google: Schema.object({
    enabled: Schema.boolean().default(false).i18n({"zh-CN": {"title": "启用 Google 日历"}, "en": {"title": "Enable Google Calendar"}}),
    client_id: Schema.string()
      .default("")
      .description("Google Cloud 中创建的 OAuth 客户端 ID。建议写 ${GOOGLE_CALENDAR_CLIENT_ID}，值放 .env").i18n({"zh-CN": {"title": "Client ID"}, "en": {"title": "Client ID", "description": "OAuth client ID created in Google Cloud. Prefer ${GOOGLE_CALENDAR_CLIENT_ID} with the value in .env."}})
      .effect("reload"),
    client_secret: Schema.string()
      .default("")
      .description("Google Cloud 中创建的 OAuth 客户端密钥。建议写 ${GOOGLE_CALENDAR_CLIENT_SECRET}，值放 .env").i18n({"zh-CN": {"title": "Client Secret"}, "en": {"title": "Client secret", "description": "OAuth client secret created in Google Cloud. Prefer ${GOOGLE_CALENDAR_CLIENT_SECRET} with the value in .env."}})
      .effect("reload"),
    refresh_token: Schema.string()
      .default("")
      .description("${GOOGLE_CALENDAR_REFRESH_TOKEN}（经 auth google 获取）").i18n({"zh-CN": {"title": "Refresh Token"}, "en": {"title": "Refresh token", "description": "${GOOGLE_CALENDAR_REFRESH_TOKEN} (via auth google)."}})
      .effect("reload"),
    calendar_id: Schema.string()
      .default("primary")
      .description("日历 ID（默认 primary）").i18n({"zh-CN": {"title": "日历 ID"}, "en": {"title": "Calendar ID", "description": "Calendar ID (default: primary)."}})
      .effect("reload"),
    token_file: Schema.string()
      .default("")
      .description(
        "refresh_token 持久化 JSON 路径（可选）"
      ).i18n({"zh-CN": {"title": "Token 文件"}, "en": {"title": "Token file", "description": "Optional JSON path for rotated refresh_token."}})
      .effect("reload"),
  }).i18n({"zh-CN": {"title": "Google 日历"}, "en": {"title": "Google Calendar"}}).fieldLevels(["global"]),
  microsoft: Schema.object({
    enabled: Schema.boolean().default(false).i18n({"zh-CN": {"title": "启用 Microsoft 日历"}, "en": {"title": "Enable Microsoft Calendar"}}),
    client_id: Schema.string()
      .default("")
      .description("Microsoft Entra（Azure）应用注册的客户端 ID。建议写 ${MS_GRAPH_CLIENT_ID}，值放 .env").i18n({"zh-CN": {"title": "Client ID"}, "en": {"title": "Client ID", "description": "Client ID of the Microsoft Entra (Azure) app registration. Prefer ${MS_GRAPH_CLIENT_ID} with the value in .env."}})
      .effect("reload"),
    client_secret: Schema.string()
      .default("")
      .description("可选（公共客户端留空）；${MS_GRAPH_CLIENT_SECRET}").i18n({"zh-CN": {"title": "Client Secret"}, "en": {"title": "Client secret", "description": "Optional for public clients. ${MS_GRAPH_CLIENT_SECRET}"}})
      .effect("reload"),
    refresh_token: Schema.string()
      .default("")
      .description("${MS_GRAPH_REFRESH_TOKEN}（经 auth microsoft 获取）").i18n({"zh-CN": {"title": "Refresh Token"}, "en": {"title": "Refresh token", "description": "${MS_GRAPH_REFRESH_TOKEN} (via auth microsoft)."}})
      .effect("reload"),
    tenant: Schema.string()
      .default("common")
      .description("Azure 租户（默认 common）").i18n({"zh-CN": {"title": "租户"}, "en": {"title": "Tenant", "description": "Azure tenant (default: common)."}})
      .effect("reload"),
    calendar_id: Schema.string()
      .default("")
      .description("日历 ID（留空为默认日历）").i18n({"zh-CN": {"title": "日历 ID"}, "en": {"title": "Calendar ID", "description": "Calendar ID (empty for default)."}})
      .effect("reload"),
    token_file: Schema.string()
      .default("")
      .description(
        "refresh_token 持久化 JSON 路径（可选）"
      ).i18n({"zh-CN": {"title": "Token 文件"}, "en": {"title": "Token file", "description": "Optional JSON path for rotated refresh_token."}})
      .effect("reload"),
  }).i18n({"zh-CN": {"title": "Microsoft 日历"}, "en": {"title": "Microsoft Calendar"}}).fieldLevels(["global"]),
  // ADR 0050 / 0055: one shared calendar backend, so every field stays global; the switch works at every level.
}).featureLevels(["global", "adapter", "endpoint", "conversation"]);

export type CalendarConfig = Schema.Output<typeof calendarConfig>;

export function assertCalendarTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: timezone }).format(0);
  } catch {
    throw new TypeError(
      `calendar timezone 必须是有效的 IANA 时区：${timezone}`
    );
  }
}

export { cleanSecret } from "./secrets.js";
