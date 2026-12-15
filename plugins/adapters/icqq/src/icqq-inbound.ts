/**
 * icqq 入站事件归一化（post_type / message_type / message 段）
 */
import { toCanonicalSegments, type MessageSegment } from "zhin.js";
import { InboundMessageDeduper, promoteInboundMessagePayload } from "zhin.js/adapter";
import { parseCqMessage, icqqMediaRefFromString } from "./cq-message.js";
import { extractForwardResidFromJsonElement } from "./forward-msg.js";
import type { GroupRole } from "./types.js";

/** 守护进程推送的通用事件壳 */
export interface IcqqEventBase {
  post_type?: string;
  self_id?: number;
}

/** post_type=message 时的消息体（字段随 icqqjs/cli 演进，未知字段保留） */
export interface IcqqMessageEvent extends IcqqEventBase {
  post_type: "message";
  message_id?: string;
  msg_id?: string;
  user_id: number;
  user_uid?: string;
  time: number;
  seq?: number;
  message_type: string;
  sub_type?: string;
  raw_message?: string;
  message?: IcqqMessageElement[];
  sender?: {
    user_id?: number;
    user_uid?: string;
    nickname?: string;
    card?: string;
    /** 群临时会话来源群号 */
    group_id?: number;
    /** 群成员角色：owner | admin | member */
    role?: GroupRole | string;
  };
  from_id?: number;
  from_uid?: string;
  group_id?: number;
  to_id?: number;
  nickname?: string;
  /** 旧版仅有 type 无 message_type */
  type?: "group" | "private";
  /** oicq Message#source：被引用回复的源消息 */
  source?: IcqqMessageSource;
}

/** oicq 引用源消息（与 MessageEvent.source 对齐） */
export interface IcqqMessageSource {
  message_id?: string;
  msg_id?: string | number | bigint;
  seq?: number;
  rand?: number;
  time?: number;
  user_id?: number;
  group_id?: number;
  message_type?: string;
  raw_message?: string;
  /** 元素数组，或 NT 推送的纯文本摘要 */
  message?: IcqqMessageElement[] | string;
  sender?: {
    user_id?: number;
    nickname?: string;
    card?: string;
  };
  [key: string]: unknown;
}

interface IcqqMessageLookup {
  readonly messageId: string;
  readonly sender?: Readonly<{ id?: string; name?: string }>;
  readonly content: readonly MessageSegment[] | string;
  readonly raw?: string;
  readonly time?: number;
}

export type IcqqMessageElement = {
  type: string;
  text?: string;
  qq?: string | number;
  user_id?: string | number;
  id?: string | number;
  url?: string;
  file?: string;
  fid?: string;
  name?: string;
  size?: number;
  seconds?: number;
  [key: string]: unknown;
};

export interface IcqqInboundMediaResolver {
  getPttUrl(element: IcqqMessageElement): Promise<string | null | undefined>;
  getVideoUrl(element: IcqqMessageElement): Promise<string | null | undefined>;
}

/**
 * Resolve ICQQ's opaque protobuf media references while the endpoint-owned
 * native client is still available. Resolution failure preserves the opaque
 * reference, so canonical ingress stays truthful and can report unsupported
 * media instead of inventing a URL.
 */
export async function resolveIcqqInboundMedia(
  elements: IcqqMessageElement[] | undefined,
  resolver: IcqqInboundMediaResolver,
): Promise<void> {
  if (!elements?.length) return;
  await Promise.all(elements.map(async (element) => {
    if (!element || typeof element !== "object") return;
    if (typeof element.url === "string" && element.url) return;
    try {
      const url = element.type === "record" || element.type === "audio"
        ? await resolver.getPttUrl(element)
        : element.type === "video"
          ? await resolver.getVideoUrl(element)
          : undefined;
      if (typeof url === "string" && url) element.url = url;
    } catch {
      // The original platform reference remains the canonical fallback.
    }
  }));
}

/** 归一化后供适配器使用的入站消息 */
export interface NormalizedIcqqInbound {
  messageId: string;
  idSource: "message_id" | "msg_id" | "seq" | "synthetic";
  channelType: "group" | "private";
  channelId: string;
  /** 群临时会话：来源群号 */
  channelParentGroupId?: string;
  /** 群聊时来自 group_name */
  groupName?: string;
  userId: string;
  nickname: string;
  /** 群聊时来自 sender.role（私聊无） */
  senderRole?: GroupRole;
  content: MessageSegment[];
  rawMessage: string;
  timestampMs: number;
  raw: IcqqMessageEvent;
}

const ICQQ_GROUP_ROLES = new Set<GroupRole>(["owner", "admin", "member"]);

/** 从 sender.role 解析群成员角色（供 Message.$sender → resolveSenderRoles） */
export function parseIcqqSenderGroupRole(
  sender: { role?: unknown } | undefined,
): GroupRole | undefined {
  const raw = sender?.role;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const role = raw.trim().toLowerCase() as GroupRole;
  return ICQQ_GROUP_ROLES.has(role) ? role : undefined;
}

/**
 * 判断入站消息是否 @ 了本机账号（uin = endpoint 配置 name，即 QQ 号）。
 * 新 Plugin Runtime 的 Message.content 为纯文本，at 信息只能经 metadata 传递，
 * endpoint 在 admit 时用本函数标注 `metadata.mentioned`（供 Agent Host 的 @ 触发）。
 */
export function isIcqqBotMentioned(input: {
  readonly uin: string;
  readonly content?: readonly MessageSegment[] | null;
  readonly rawMessage?: string;
}): boolean {
  const uin = String(input.uin ?? "").trim();
  if (!uin) return false;
  if (
    promoteInboundMessagePayload<{ segments: readonly MessageSegment[]; mentioned?: boolean }>(
      { segments: input.content ?? [] },
      uin,
    ).mentioned === true
  ) {
    return true;
  }
  const raw = input.rawMessage ?? "";
  if (!raw) return false;
  const escaped = uin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // OneBot CQ 码 `[CQ:at,qq=uin]`；QQ 频道 markdown `<@!uin>`
  return new RegExp(`\\[CQ:at,qq=${escaped}\\]`, "u").test(raw)
    || new RegExp(`<@!?${escaped}>`, "u").test(raw);
}

const MESSAGE_POST_TYPES = new Set(["message"]);

function isMessagePostType(postType: unknown): boolean {
  if (typeof postType !== "string" || postType === "") return false;
  if (MESSAGE_POST_TYPES.has(postType)) return true;
  // 如 message.private / message.group
  return postType.startsWith("message.");
}

/** 从事件壳中取出 OneBot/icqq 载荷（兼容 data 嵌套或字段在根级） */
export function unwrapIcqqEventPayload(event: {
  data?: unknown;
  [key: string]: unknown;
}): unknown {
  const nested = event.data;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const d = nested as Record<string, unknown>;
    if (isRecognizedIcqqPayload(d)) {
      return nested;
    }
    for (const key of ["data", "detail", "payload", "event"]) {
      const inner = d[key];
      if (inner && typeof inner === "object" && !Array.isArray(inner)) {
        return inner;
      }
    }
  }

  const { id: _id, event: _ev, data: _data, ok: _ok, ...rest } = event;
  if (isRecognizedIcqqPayload(rest)) {
    return rest;
  }
  return nested;
}

function isRecognizedIcqqPayload(d: Record<string, unknown>): boolean {
  const pt = d.post_type;
  if (typeof pt === "string") {
    if (
      isMessagePostType(pt) ||
      pt === "notice" ||
      pt === "request" ||
      pt === "meta_event" ||
      pt.startsWith("notice.") ||
      pt.startsWith("request.") ||
      pt.startsWith("system.")
    ) {
      return true;
    }
  }
  return (
    d.message_type != null ||
    d.raw_message != null ||
    d.message != null ||
    d.type === "group" ||
    d.type === "private" ||
    d.notice_type != null ||
    d.request_type != null ||
    d.meta_event_type != null
  );
}

export function resolveIcqqInboundUserId(
  data: Record<string, unknown>,
): number | undefined {
  const sender = data.sender;
  if (sender && typeof sender === "object" && !Array.isArray(sender)) {
    const suid = (sender as { user_id?: unknown }).user_id;
    if (suid != null) return Number(suid);
  }
  if (data.user_id != null) return Number(data.user_id);
  if (data.from_id != null) return Number(data.from_id);
  return undefined;
}

export function isIcqqMessagePostType(
  data: unknown,
): data is IcqqMessageEvent {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  if (isMessagePostType(d.post_type)) return true;
  // 其它 post_type（notice/request 等）明确排除
  if (d.post_type != null && d.post_type !== "") return false;
  const hasBody =
    typeof d.raw_message === "string" ||
    Array.isArray(d.message) ||
    typeof d.message_type === "string" ||
    d.type === "group" ||
    d.type === "private";
  return hasBody && resolveIcqqInboundUserId(d) != null;
}

export function shouldSkipSelfInboundMessage(
  data: IcqqMessageEvent,
): boolean {
  if (data.self_id == null || data.user_id == null) return false;
  return Number(data.self_id) === Number(data.user_id);
}

/** 登录后的机器人 QQ 号；仅正整数有效（mock/未登录的 0、NaN、空均视为未知）。 */
export function resolveIcqqSelfUserId(client: { uin?: number | string }): string | undefined {
  const raw = client?.uin;
  if (typeof raw !== "number" && typeof raw !== "string") return undefined;
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) return undefined;
  const uin = Number(raw);
  return Number.isSafeInteger(uin) && uin > 0 ? String(uin) : undefined;
}

/** 群临时会话私聊：icqq message_type=private & sub_type=group */
export function isIcqqGroupTempPrivateMessage(data: IcqqMessageEvent): boolean {
  const messageType =
    data.message_type ??
    (data.type === "group" || data.type === "private" ? data.type : undefined);
  if (messageType !== "private") return false;
  if (data.sub_type === "group") return true;
  const groupId = data.sender?.group_id;
  return typeof groupId === "number" && groupId > 0;
}

export function resolveChannelFromIcqqMessage(
  data: IcqqMessageEvent,
): {
  channelType: "group" | "private";
  channelId: string;
  channelParentGroupId?: string;
} {
  if (isIcqqGroupTempPrivateMessage(data)) {
    const groupId = data.sender?.group_id ?? data.group_id;
    const userId = resolveIcqqInboundUserId(
      data as unknown as Record<string, unknown>,
    );
    if (groupId != null && userId != null) {
      return {
        channelType: "private",
        channelId: String(userId),
        channelParentGroupId: String(groupId),
      };
    }
  }

  const messageType =
    data.message_type ??
    (data.type === "group" || data.type === "private" ? data.type : undefined);

  if (messageType === "group" || data.group_id != null) {
    return {
      channelType: "group",
      channelId: String(data.group_id ?? data.from_id ?? data.user_id),
    };
  }
  return {
    channelType: "private",
    channelId: String(data.from_id ?? data.user_id),
  };
}

export function resolveIcqqInboundMessageId(
  data: IcqqMessageEvent,
  channelId: string,
): { id: string; source: "message_id" | "msg_id" | "seq" | "synthetic" } {
  if (data.message_id != null && String(data.message_id) !== "") {
    return { id: String(data.message_id), source: "message_id" };
  }
  if (data.msg_id != null && String(data.msg_id) !== "") {
    return { id: String(data.msg_id), source: "msg_id" };
  }
  if (data.seq != null && String(data.seq) !== "") {
    return { id: String(data.seq), source: "seq" };
  }
  const uid =
    resolveIcqqInboundUserId(data as unknown as Record<string, unknown>) ?? 0;
  return {
    id: `${data.time}_${uid}_${channelId}`,
    source: "synthetic",
  };
}

export function icqqElementsToSegments(
  elements: IcqqMessageElement[] | undefined,
): MessageSegment[] | null {
  if (!elements?.length) return null;
  const out: MessageSegment[] = [];
  let lastBfaceLabel: string | undefined;

  for (const el of elements) {
    if (!el || typeof el !== "object") continue;
    const type = el.type;
    switch (type) {
      case "text":
        if (el.text != null && el.text !== "") {
          const text = String(el.text);
          // QQ 协议常在 bface 旁附带一条同文案的降级 text（如 "[动画表情]"），避免拼出重复占位。
          if (lastBfaceLabel !== undefined && text === lastBfaceLabel) {
            lastBfaceLabel = undefined;
            break;
          }
          lastBfaceLabel = undefined;
          out.push({ type: "text", data: { text } });
        }
        break;
      case "at": {
        lastBfaceLabel = undefined;
        const atId = String(el.qq ?? el.user_id ?? "");
        const name =
          typeof el.name === "string"
            ? el.name
            : typeof el.nickname === "string"
              ? el.nickname
              : undefined;
        out.push({
          type: "at",
          data: name
            ? { qq: atId, user_id: atId, id: atId, name }
            : { qq: atId, user_id: atId, id: atId },
        });
        break;
      }
      case "face":
      case "sface": {
        lastBfaceLabel = undefined;
        const hasId = el.id != null && String(el.id).trim() !== "";
        const faceId = hasId ? Number(el.id) : Number.NaN;
        const label = typeof el.text === "string" && el.text.trim() ? el.text.trim() : undefined;
        if (Number.isFinite(faceId)) {
          out.push({
            type: "face",
            data: label ? { id: faceId, name: label } : { id: faceId },
          });
        } else if (label) {
          out.push({ type: "text", data: { text: label } });
        }
        break;
      }
      case "bface": {
        const label = el.text ? String(el.text) : "";
        const prev = out[out.length - 1];
        const prevDuplicate = Boolean(label) && prev?.type === "text" && prev.data?.text === label;
        // ICQQ 的原创表情 file 是两个 MD5 加包编号，不是本地文件路径。
        const file = typeof el.file === "string" ? el.file : "";
        if (/^[a-f\d]{64}\d+$/i.test(file)) {
          const md5 = file.slice(0, 32).toLowerCase();
          out.push({
            type: "image",
            data: { media: { kind: "url", value: `https://gxh.vip.qq.com/club/item/parcel/item/${md5.slice(0, 2)}/${md5}/raw300.gif`, mime_type: "image/gif" } },
          });
        }
        // 保留标签：下载或识图失败时仍能读懂表情的文字含义；若紧邻前一条已是同文案则不再重复追加。
        if (label) {
          if (!prevDuplicate) {
            out.push({ type: "text", data: { text: label } });
          }
          lastBfaceLabel = label;
        } else {
          lastBfaceLabel = undefined;
        }
        break;
      }
      case "image": {
        const value = String(el.url ?? el.file ?? "");
        if (!value) break;
        out.push({
          type: "image",
          data: { media: icqqMediaRefFromElement(value, el) },
        });
        break;
      }
      case "flash": {
        const value = String(el.url ?? el.file ?? "");
        if (!value) break;
        out.push({
          type: "image",
          data: { media: icqqMediaRefFromElement(value, el), flash: true },
        });
        break;
      }
      case "forward": {
        const forwardResid = String(
          el.id ?? el.resid ?? el.res_id ?? el.file ?? "",
        ).trim();
        if (forwardResid) {
          out.push({
            type: "forward",
            data: { id: forwardResid, resid: forwardResid },
          });
        } else {
          out.push({ type: "text", data: { text: "[聊天记录]" } });
        }
        break;
      }
      case "light_app": {
        const forwardResid = extractForwardResidFromJsonElement(el);
        if (forwardResid) {
          out.push({
            type: "forward",
            data: { id: forwardResid, resid: forwardResid },
          });
          break;
        }
        const richShare = extractRichShareFromJsonElement(el);
        if (richShare) {
          out.push(richShare);
        } else if (el.text != null && el.text !== "") {
          out.push({ type: "text", data: { text: String(el.text) } });
        } else {
          out.push({ type: "text", data: { text: "[聊天记录]" } });
        }
        break;
      }
      case "xml": {
        const forwardResid = extractForwardResidFromJsonElement(el);
        if (forwardResid) {
          out.push({
            type: "forward",
            data: { id: forwardResid, resid: forwardResid },
          });
        } else if (el.text != null && el.text !== "") {
          out.push({ type: "text", data: { text: String(el.text) } });
        } else {
          out.push({ type: "text", data: { text: "[聊天记录]" } });
        }
        break;
      }
      case "reply": {
        const replyId = String(el.id ?? el.message_id ?? "");
        if (replyId) {
          out.push({
            type: "reply",
            data: { id: replyId, message_id: replyId },
          });
        }
        break;
      }
      case "json": {
        const forwardResid = extractForwardResidFromJsonElement(el);
        if (forwardResid) {
          out.push({
            type: "forward",
            data: { id: forwardResid, resid: forwardResid },
          });
          break;
        }
        const replyFromJson = resolveReplyIdFromJsonElement(el);
        if (replyFromJson) {
          out.push({
            type: "reply",
            data: { id: replyFromJson, message_id: replyFromJson },
          });
          break;
        }
        const richShare = extractRichShareFromJsonElement(el);
        if (richShare) {
          out.push(richShare);
        } else if (el.text != null && el.text !== "") {
          out.push({ type: "text", data: { text: String(el.text) } });
        }
        break;
      }
      case "record":
      case "audio": {
        const value = String(el.url ?? el.file ?? "");
        if (!value) break;
        out.push({
          type: "audio",
          data: {
            media: icqqMediaRefFromElement(value, el),
            ...(typeof el.seconds === "number" ? { duration: el.seconds } : {}),
          },
        });
        break;
      }
      case "video": {
        const value = String(el.url ?? el.file ?? "");
        if (!value) break;
        out.push({
          type: "video",
          data: {
            media: icqqMediaRefFromElement(value, el),
            ...(typeof el.seconds === "number" ? { duration: el.seconds } : {}),
          },
        });
        break;
      }
      case "file": {
        const value = String(el.url ?? el.file ?? el.fid ?? "");
        if (!value) break;
        const name = typeof el.name === "string" && el.name ? el.name : undefined;
        out.push({
          type: "file",
          data: {
            media: icqqMediaRefFromElement(value, el),
            ...(name ? { name } : {}),
          },
        });
        break;
      }
      case "share": {
        const url = typeof el.url === "string" ? el.url.trim() : "";
        const title = typeof el.title === "string" ? el.title.trim() : "";
        if (!url || !title) break;
        const description = typeof el.summary === "string" && el.summary
          ? el.summary
          : undefined;
        const image = typeof el.image === "string" && el.image ? el.image : undefined;
        const audio = typeof el.audio === "string" && el.audio ? el.audio : undefined;
        const content = typeof el.content === "string" && el.content ? el.content : undefined;
        const rawConfig = el.config && typeof el.config === "object" && !Array.isArray(el.config)
          ? el.config as Record<string, unknown>
          : undefined;
        const appid = Number(rawConfig?.appid);
        const config = Number.isSafeInteger(appid) && appid > 0
          ? {
              appid,
              ...(typeof rawConfig?.appname === "string" && rawConfig.appname
                ? { package: rawConfig.appname }
                : {}),
              ...(typeof rawConfig?.appsign === "string" && rawConfig.appsign
                ? { sign: rawConfig.appsign }
                : {}),
            }
          : undefined;
        out.push({
          type: "share",
          data: {
            url,
            title,
            ...(description ? { description } : {}),
            ...(image ? { image } : {}),
            ...(audio ? { audio } : {}),
            ...(content ? { content } : {}),
            ...(config ? { config } : {}),
          },
        });
        break;
      }
      default:
        if (el.text != null && el.text !== "") {
          out.push({ type: "text", data: { text: String(el.text) } });
        }
        break;
    }
  }
  return out.length ? out : null;
}

function icqqMediaRefFromElement(
  value: string,
  element: IcqqMessageElement,
): ReturnType<typeof icqqMediaRefFromString> {
  const media = icqqMediaRefFromString(value);
  const fileName = typeof element.name === "string" && element.name
    ? element.name
    : undefined;
  const size = typeof element.size === "number" && Number.isFinite(element.size)
    ? element.size
    : undefined;
  return {
    ...media,
    ...(fileName ? { file_name: fileName } : {}),
    ...(size != null ? { size } : {}),
  };
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed JSON
  }
  return null;
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function firstHttpUrl(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
    try {
      const parsed = new URL(candidate);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password) {
        return candidate;
      }
    } catch {
      // ignore non-URL values
    }
  }
  return undefined;
}

function asPlainRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * 从非转发、非引用的 QQ `json` / `light_app` 卡片载荷中提取结构化分享信息，
 * 归一化为 canonical `share` 段（保留 title / description / url / image / audio / source）。
 */
export function extractRichShareFromJsonElement(
  el: IcqqMessageElement,
): MessageSegment | null {
  let record = parseJsonRecord(el.data) ?? parseJsonRecord(el.text);
  if (!record) return null;

  const bytes = record.bytesData ?? record.bytes_data ?? record.bytes;
  if (typeof bytes === "string" && bytes.trim()) {
    const inner = parseJsonRecord(bytes);
    if (inner) record = inner;
  }

  const meta = asPlainRecord(record.meta);
  const viewKey = typeof record.view === "string" ? record.view : undefined;
  const sub =
    asPlainRecord(meta?.news)
    ?? asPlainRecord(meta?.detail_1)
    ?? asPlainRecord(meta?.music)
    ?? asPlainRecord(meta?.detail)
    ?? (viewKey ? asPlainRecord(meta?.[viewKey]) : undefined);

  const subTitle = firstNonEmptyString(sub?.title, sub?.name);
  const subDesc = firstNonEmptyString(sub?.desc, sub?.summary, sub?.content, sub?.subTitle);
  const topPrompt = firstNonEmptyString(record.prompt);
  const topDesc = firstNonEmptyString(record.desc);

  const title = subTitle ?? topPrompt ?? topDesc;
  if (!title) return null;

  const rawDesc = subDesc ?? (subTitle ? topDesc : undefined);
  const description = rawDesc && rawDesc !== title ? rawDesc : undefined;
  const url = firstHttpUrl(
    sub?.jumpUrl,
    sub?.qqdocurl,
    sub?.url,
    sub?.link,
    sub?.actionData,
    record.url,
  );
  const image = firstHttpUrl(
    sub?.preview,
    sub?.image,
    sub?.pic,
    sub?.cover,
    sub?.icon,
  );
  const audio = firstHttpUrl(sub?.musicUrl, sub?.audio);
  const rawSource = firstNonEmptyString(sub?.tag, sub?.source, sub?.appName, topDesc);
  const source = rawSource && rawSource !== title && rawSource !== description ? rawSource : undefined;

  if (!url && !description && !image && !audio) return null;

  return {
    type: "share",
    data: {
      title,
      ...(description ? { description } : {}),
      ...(url ? { url } : {}),
      ...(image ? { image } : {}),
      ...(audio ? { audio } : {}),
      ...(source ? { source } : {}),
    },
  };
}

function resolveReplyIdFromJsonElement(el: IcqqMessageElement): string | undefined {
  let payload: unknown = el.data ?? el;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload) as unknown;
    } catch {
      return undefined;
    }
  }
  if (!payload || typeof payload !== "object") return undefined;
  const record = payload as Record<string, unknown>;
  const refer =
    record.msgRefer ??
    record.reply ??
    record.resid ??
    record.message_id ??
    record.id;
  if (refer && typeof refer === "object") {
    const r = refer as Record<string, unknown>;
    const id = r.msgId ?? r.message_id ?? r.id ?? r.msg_id;
    if (id != null && String(id)) return String(id);
  }
  if (typeof refer === "string" && refer) return refer;
  if (typeof refer === "number") return String(refer);
  return undefined;
}

const MAX_SOURCE_WALK_DEPTH = 10;

function icqqSourceMessageBody(s: IcqqMessageSource): unknown {
  return (s as Record<string, unknown>).message;
}

function icqqSourceHasBody(s: IcqqMessageSource): boolean {
  const body = icqqSourceMessageBody(s);
  if (Array.isArray(body) && body.length > 0) return true;
  if (typeof body === "string" && body.trim().length > 0) return true;
  return typeof s.raw_message === "string" && s.raw_message.length > 0;
}

function looksLikeIcqqMessageSource(value: unknown): value is IcqqMessageSource {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  // 整条入站事件也有 message_id，不能与 oicq Message#source 混淆
  if (r.post_type != null || r.message_type != null) return false;
  const s = value as IcqqMessageSource;
  if (!icqqSourceHasBody(s)) return false;
  return !!resolveQuoteIdFromIcqqSource(value);
}

/** 载荷可能把 source 嵌在 data / event 等字段，深度查找 */
export function findIcqqNestedMessageSource(
  root: unknown,
  maxDepth = MAX_SOURCE_WALK_DEPTH,
): IcqqMessageSource | undefined {
  const seen = new Set<unknown>();
  function walk(node: unknown, depth: number): IcqqMessageSource | undefined {
    if (depth > maxDepth || node == null) return undefined;
    if (typeof node !== "object") return undefined;
    if (seen.has(node)) return undefined;
    seen.add(node);

    if (looksLikeIcqqMessageSource(node)) {
      return node as IcqqMessageSource;
    }

    const record = node as Record<string, unknown>;
    if (record.source && looksLikeIcqqMessageSource(record.source)) {
      return record.source as IcqqMessageSource;
    }

    for (const value of Object.values(record)) {
      if (value && typeof value === "object") {
        const hit = walk(value, depth + 1);
        if (hit) return hit;
      }
    }
    return undefined;
  }
  return walk(root, 0);
}

export interface IcqqQuoteContext {
  readonly groupId?: number;
  readonly messageType?: string;
}

function toUint32(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) return undefined;
  return n;
}

function toFiniteInt(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) return undefined;
  return n;
}

function encodeIcqqGroupMessageId(
  gid: number,
  uin: number,
  seq: number,
  rand: number,
  time: number,
  pktnum = 1,
): string {
  const buf = Buffer.allocUnsafe(21);
  buf.writeUInt32BE(gid, 0);
  buf.writeUInt32BE(uin, 4);
  buf.writeInt32BE(seq & 0xffffffff, 8);
  buf.writeInt32BE(rand & 0xffffffff, 12);
  buf.writeUInt32BE(time, 16);
  buf.writeUInt8(pktnum > 1 ? pktnum : 1, 20);
  return buf.toString("base64");
}

function encodeIcqqDmMessageId(
  uin: number,
  seq: number,
  rand: number,
  time: number,
  flag = 0,
): string {
  const buf = Buffer.allocUnsafe(17);
  buf.writeUInt32BE(uin, 0);
  buf.writeInt32BE(seq & 0xffffffff, 4);
  buf.writeInt32BE(rand & 0xffffffff, 8);
  buf.writeUInt32BE(time, 12);
  buf.writeUInt8(flag, 16);
  return buf.toString("base64");
}

/** 从 oicq MessageEvent.source 解析被引用消息的 message_id */
export function resolveQuoteIdFromIcqqSource(
  source: unknown,
  context?: IcqqQuoteContext,
): string | undefined {
  if (!source || typeof source !== "object") return undefined;
  const s = source as IcqqMessageSource;
  if (s.message_id != null && String(s.message_id).trim()) {
    return String(s.message_id).trim();
  }
  const seq = toFiniteInt(s.seq);
  const rand = toFiniteInt(s.rand);
  const time = toUint32(s.time);
  const userId = toUint32(s.user_id ?? s.sender?.user_id);
  const groupId = toUint32(s.group_id ?? context?.groupId);

  if (
    groupId != null &&
    groupId > 0 &&
    userId != null &&
    seq != null &&
    rand != null &&
    time != null
  ) {
    return encodeIcqqGroupMessageId(groupId, userId, seq, rand, time);
  }

  const messageType = s.message_type ?? context?.messageType;
  if (
    messageType === "private" &&
    groupId == null &&
    userId != null &&
    seq != null &&
    rand != null &&
    time != null
  ) {
    return encodeIcqqDmMessageId(userId, seq, rand, time);
  }

  // NT 引用源常仅有 seq/rand，无 message_id；优先于 64 位 msg_id，避免破坏 getChatHistory(seq)
  if (seq != null) {
    return rand != null ? `${seq}:${rand}` : String(seq);
  }

  if (s.msg_id != null && String(s.msg_id).trim()) {
    return String(s.msg_id).trim();
  }
  return undefined;
}

function icqqSourceToContentSegments(
  s: IcqqMessageSource,
): MessageSegment[] {
  const body = icqqSourceMessageBody(s);
  if (Array.isArray(body) && body.length) {
    return icqqElementsToSegments(body as IcqqMessageElement[]) ?? [];
  }
  if (typeof body === "string" && body.trim()) {
    return [{ type: "text", data: { text: body.trim() } }];
  }
  if (typeof s.raw_message === "string" && s.raw_message) {
    return parseCqMessage(s.raw_message);
  }
  return [];
}

/** Convert an ICQQ source into the adapter-local lookup payload. */
export function messageLookupFromIcqqSource(
  source: unknown,
  context?: IcqqQuoteContext,
): IcqqMessageLookup | null {
  if (!source || typeof source !== "object") return null;
  const s = source as IcqqMessageSource;
  const body = icqqSourceMessageBody(s);
  const content = icqqSourceToContentSegments(s);
  const messageId = resolveQuoteIdFromIcqqSource(source, context);
  if (!messageId && !content.length) return null;
  const senderRaw = s.sender;
  const senderFromUserId =
    s.user_id != null
      ? { id: String(s.user_id), name: "" }
      : undefined;
  return {
    messageId: messageId ?? `seq:${s.seq ?? 0}:${s.rand ?? 0}`,
    sender: senderRaw
      ? {
          id: String(senderRaw.user_id ?? ""),
          name: String(senderRaw.nickname ?? senderRaw.card ?? ""),
        }
      : senderFromUserId,
    content,
    raw:
      typeof s.raw_message === "string"
        ? s.raw_message
        : typeof body === "string"
          ? body
          : undefined,
    time: typeof s.time === "number" ? s.time : undefined,
  };
}

function icqqQuoteContextFromEvent(data: IcqqMessageEvent): IcqqQuoteContext {
  return {
    groupId: data.group_id,
    messageType: data.message_type ?? data.type,
  };
}

/** 从事件顶层字段解析引用 message_id（与 message 段互补） */
export function resolveIcqqQuoteIdFromEvent(
  data: IcqqMessageEvent,
): string | undefined {
  const quoteCtx = icqqQuoteContextFromEvent(data);
  const fromSource =
    resolveQuoteIdFromIcqqSource(data.source, quoteCtx) ??
    resolveQuoteIdFromIcqqSource(findIcqqNestedMessageSource(data), quoteCtx);
  if (fromSource) return fromSource;

  const ext = data as IcqqMessageEvent & Record<string, unknown>;
  const candidates = [
    ext.reply,
    ext.quoted_message_id,
    ext.quote_message_id,
    ext.source_message_id,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
    if (typeof c === "number") return String(c);
    if (c && typeof c === "object") {
      const r = c as Record<string, unknown>;
      const id = r.id ?? r.message_id ?? r.msg_id ?? r.msgId;
      if (id != null && String(id)) return String(id);
    }
  }
  return undefined;
}

function mergeReplyFromRawMessage(
  content: MessageSegment[],
  rawMessage: string,
): MessageSegment[] {
  if (!rawMessage || quoteIdFromSegments(content)) return content;
  const fromRaw = parseCqMessage(rawMessage);
  const quoteFromRaw = quoteIdFromSegments(fromRaw);
  if (!quoteFromRaw) return content;
  return [
    { type: "reply", data: { message_id: quoteFromRaw } },
    ...content.filter((s) => s.type !== "reply"),
  ];
}

function mergeReplyFromSource(
  content: MessageSegment[],
  data: IcqqMessageEvent,
): MessageSegment[] {
  if (quoteIdFromSegments(content)) return content;
  const quoteCtx = icqqQuoteContextFromEvent(data);
  const quoteId =
    resolveQuoteIdFromIcqqSource(data.source, quoteCtx) ??
    resolveQuoteIdFromIcqqSource(findIcqqNestedMessageSource(data), quoteCtx);
  if (!quoteId) return content;
  return [
    { type: "reply", data: { message_id: quoteId } },
    ...content.filter((s) => s.type !== "reply"),
  ];
}

function quoteIdFromSegments(content: readonly MessageSegment[]): string | undefined {
  return promoteInboundMessagePayload<{ segments: readonly MessageSegment[]; replyTo?: { readonly id: string } }>(
    { segments: content },
    undefined,
  ).replyTo?.id;
}

const MAX_QUOTE_SUMMARY_CHARS = 200;

function normalizeQuoteSummaryText(raw: string): string | undefined {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return undefined;
  return collapsed.slice(0, MAX_QUOTE_SUMMARY_CHARS);
}

function summarizeIcqqElementsForQuote(
  elements: readonly IcqqMessageElement[],
): string | undefined {
  const parts: string[] = [];
  let lastBfaceLabel: string | undefined;

  for (const el of elements) {
    if (!el || typeof el !== "object") continue;
    switch (el.type) {
      case "text": {
        if (el.text != null && el.text !== "") {
          const text = String(el.text);
          if (lastBfaceLabel !== undefined && text === lastBfaceLabel) {
            lastBfaceLabel = undefined;
            break;
          }
          lastBfaceLabel = undefined;
          parts.push(text);
        }
        break;
      }
      case "at":
      case "mention": {
        lastBfaceLabel = undefined;
        const label = firstNonEmptyString(el.name, el.nickname, el.text)
          ?? (el.qq != null && String(el.qq).trim() ? String(el.qq).trim() : undefined)
          ?? (el.user_id != null && String(el.user_id).trim() ? String(el.user_id).trim() : undefined);
        if (label) {
          parts.push(label.startsWith("@") ? label : `@${label}`);
        }
        break;
      }
      case "image":
      case "flash":
        lastBfaceLabel = undefined;
        parts.push("[图片]");
        break;
      case "video":
        lastBfaceLabel = undefined;
        parts.push("[视频]");
        break;
      case "record":
      case "audio":
        lastBfaceLabel = undefined;
        parts.push("[语音]");
        break;
      case "file": {
        lastBfaceLabel = undefined;
        const name = typeof el.name === "string" ? el.name.trim() : "";
        parts.push(name ? `[文件:${name}]` : "[文件]");
        break;
      }
      case "forward":
        lastBfaceLabel = undefined;
        parts.push("[聊天记录]");
        break;
      case "face":
      case "sface": {
        lastBfaceLabel = undefined;
        const label = typeof el.text === "string" && el.text.trim() ? el.text.trim() : "[表情]";
        parts.push(label);
        break;
      }
      case "bface": {
        const label = typeof el.text === "string" && el.text.trim() ? el.text.trim() : "[表情]";
        if (parts[parts.length - 1] !== label) {
          parts.push(label);
        }
        lastBfaceLabel = label;
        break;
      }
      case "share": {
        lastBfaceLabel = undefined;
        const title = typeof el.title === "string" ? el.title.trim() : "";
        parts.push(title ? `[分享] ${title}` : "[分享]");
        break;
      }
      case "json":
      case "light_app":
      case "xml": {
        lastBfaceLabel = undefined;
        if (extractForwardResidFromJsonElement(el)) {
          parts.push("[聊天记录]");
          break;
        }
        const share = extractRichShareFromJsonElement(el);
        const shareData = share?.data as Record<string, unknown> | undefined;
        const shareTitle = typeof shareData?.title === "string" ? shareData.title.trim() : "";
        if (shareTitle) {
          parts.push(shareTitle);
        } else if (typeof el.text === "string" && el.text.trim()) {
          parts.push(el.text.trim());
        } else if (el.type === "light_app" || el.type === "xml") {
          parts.push("[聊天记录]");
        }
        break;
      }
      case "reply":
        lastBfaceLabel = undefined;
        break;
      default:
        lastBfaceLabel = undefined;
        if (typeof el.text === "string" && el.text.trim()) {
          parts.push(el.text.trim());
        }
        break;
    }
  }

  return normalizeQuoteSummaryText(parts.join(""));
}

function summarizeSegmentsForQuote(
  segments: readonly MessageSegment[],
): string | undefined {
  const parts: string[] = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== "object") continue;
    const data = (seg.data ?? {}) as Record<string, unknown>;
    switch (seg.type) {
      case "text":
        if (typeof data.text === "string" && data.text) parts.push(data.text);
        break;
      case "at":
      case "mention": {
        const label = firstNonEmptyString(data.name, data.target, data.qq, data.user_id, data.id);
        if (label) parts.push(label.startsWith("@") ? label : `@${label}`);
        break;
      }
      case "image":
        parts.push("[图片]");
        break;
      case "video":
        parts.push("[视频]");
        break;
      case "audio":
      case "record":
        parts.push("[语音]");
        break;
      case "file": {
        const name = typeof data.name === "string" ? data.name.trim() : "";
        parts.push(name ? `[文件:${name}]` : "[文件]");
        break;
      }
      case "forward":
        parts.push("[聊天记录]");
        break;
      case "face": {
        const label = firstNonEmptyString(data.name, data.text);
        parts.push(label ?? "[表情]");
        break;
      }
      case "share": {
        const title = firstNonEmptyString(data.title);
        parts.push(title ? `[分享] ${title}` : "[分享]");
        break;
      }
      case "reply":
        break;
      default:
        if (typeof data.text === "string" && data.text.trim()) {
          parts.push(data.text.trim());
        }
        break;
    }
  }
  return normalizeQuoteSummaryText(parts.join(""));
}

export interface IcqqQuoteMeta {
  readonly senderName?: string;
  readonly summary?: string;
}

/**
 * 从 oicq/QQNT `source` 提取引用消息的发送者展示名与纯文本摘要，
 * 以便被引用消息超出本地历史窗口时仍能直接呈现上下文。
 */
export function extractQuoteMetaFromIcqqSource(source: unknown): IcqqQuoteMeta {
  if (!source || typeof source !== "object") return {};
  const s = source as IcqqMessageSource;

  const senderCard = firstNonEmptyString(s.sender?.card);
  const senderNickname = firstNonEmptyString(s.sender?.nickname);
  const senderUid = s.sender?.user_id != null && String(s.sender.user_id).trim() !== ""
    ? String(s.sender.user_id).trim()
    : s.user_id != null && String(s.user_id).trim() !== ""
      ? String(s.user_id).trim()
      : undefined;
  const senderName = senderCard ?? senderNickname ?? senderUid;

  const body = icqqSourceMessageBody(s);
  let summary: string | undefined;
  if (typeof body === "string") {
    summary = normalizeQuoteSummaryText(body);
  } else if (Array.isArray(body) && body.length > 0) {
    summary = summarizeIcqqElementsForQuote(body as IcqqMessageElement[]);
  }
  if (!summary && typeof s.raw_message === "string" && s.raw_message.trim()) {
    const parsed = parseCqMessage(s.raw_message);
    summary = parsed.length > 0
      ? summarizeSegmentsForQuote(parsed)
      : normalizeQuoteSummaryText(s.raw_message);
  }

  return {
    ...(senderName ? { senderName } : {}),
    ...(summary ? { summary } : {}),
  };
}

function resolveIcqqQuoteSource(data: IcqqMessageEvent): IcqqMessageSource | undefined {
  if (data.source && typeof data.source === "object") return data.source;
  return findIcqqNestedMessageSource(data);
}

function enrichReplySegmentsFromSource(
  segments: MessageSegment[],
  data: IcqqMessageEvent,
): MessageSegment[] {
  const source = resolveIcqqQuoteSource(data);
  if (!source) return segments;
  const meta = extractQuoteMetaFromIcqqSource(source);
  if (!meta.senderName && !meta.summary) return segments;

  let enriched = false;
  return segments.map((seg) => {
    if (enriched || seg.type !== "reply" || !seg.data || typeof seg.data !== "object") {
      return seg;
    }
    enriched = true;
    const segData = seg.data as Record<string, unknown>;
    const hasSender = typeof segData.senderName === "string" && segData.senderName.trim().length > 0;
    const hasSummary = typeof segData.summary === "string" && segData.summary.trim().length > 0;
    if ((hasSender || !meta.senderName) && (hasSummary || !meta.summary)) {
      return seg;
    }
    return {
      ...seg,
      data: {
        ...segData,
        ...(!hasSender && meta.senderName ? { senderName: meta.senderName } : {}),
        ...(!hasSummary && meta.summary ? { summary: meta.summary } : {}),
      },
    };
  });
}

export function resolveInboundContent(
  data: IcqqMessageEvent,
): MessageSegment[] {
  const fromElements = icqqElementsToSegments(data.message);
  const raw = data.raw_message ?? "";
  let content: MessageSegment[];
  if (fromElements?.length) {
    content = mergeReplyFromRawMessage(fromElements, raw);
  } else if (raw) {
    content = parseCqMessage(raw);
  } else {
    content = [{ type: "text", data: { text: "" } }];
  }
  const canonical = toCanonicalSegments(mergeReplyFromSource(content, data));
  return enrichReplySegmentsFromSource(canonical, data);
}

export function normalizeIcqqInboundMessage(
  data: IcqqMessageEvent,
): NormalizedIcqqInbound | null {
  if (!isIcqqMessagePostType(data)) return null;
  const ext = data as IcqqMessageEvent & Record<string, unknown>;
  const userIdNum = resolveIcqqInboundUserId(ext);
  if (userIdNum == null) return null;
  const { channelType, channelId, channelParentGroupId } = resolveChannelFromIcqqMessage(data);
  const resolved = resolveIcqqInboundMessageId(data, channelId);
  const nickname =
    data.sender?.nickname ?? data.nickname ?? String(userIdNum);
  const senderRole =
    channelType === "group"
      ? parseIcqqSenderGroupRole(data.sender)
      : undefined;
  const rawMessage = data.raw_message ?? "";
  return {
    messageId: resolved.id,
    idSource: resolved.source,
    channelType,
    channelId,
    channelParentGroupId,
    ...(channelType === "group" && typeof ext.group_name === "string" && ext.group_name.trim()
      ? { groupName: ext.group_name.trim() }
      : {}),
    userId: String(userIdNum),
    nickname,
    senderRole,
    content: resolveInboundContent(data),
    rawMessage,
    timestampMs: data.time * 1000,
    raw: data,
  };
}

/** 按 message_id 去重（多路 subscribe 会收到同一消息多次） */
export { InboundMessageDeduper };
