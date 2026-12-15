import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { isMediaRef } from '@zhin.js/im-contract';
import { fetchOutboundMedia, isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import type { MessageSegment, SendContent } from "zhin.js";
import type { IcqqEndpointConfig } from "./protocol.js";

export type IcqqOutboundMediaMode = "file" | "base64";

function extForMime(mime: string, fallback: string): string {
  const baseMime = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  const map: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/avif": ".avif",
    "image/bmp": ".bmp",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/wave": ".wav",
    "audio/x-wav": ".wav",
    "audio/ogg": ".ogg",
    "audio/opus": ".ogg",
    "audio/webm": ".webm",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/flac": ".flac",
    "audio/amr": ".amr",
    "audio/silk": ".silk",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "video/x-matroska": ".mkv",
    "video/ogg": ".ogv",
    "video/x-msvideo": ".avi",
  };
  return map[baseMime] || fallback;
}

const DATA_URL_BASE64_RE = /^data:([^;,]*)(?:;[^;,]*)*;base64,([\s\S]+)$/i;

function sanitizeSpoolFilename(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const base = [...path.basename(trimmed.replaceAll("\\", "/"))]
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch !== "/" && ch !== "\\")
    .join("")
    .trim();
  if (!base || base === "." || base === "..") return undefined;
  return base;
}

function spoolBase64ToFile(
  base64: string,
  mime: string,
  kind: string,
  filename?: string,
): { filePath: string; cleanupTarget: string } {
  const dir = path.join(os.tmpdir(), "zhin-icqq-outbound");
  fs.mkdirSync(dir, { recursive: true });
  const safeName = sanitizeSpoolFilename(filename);
  if (safeName) {
    const subDir = path.join(dir, `${kind}-${crypto.randomBytes(6).toString("hex")}`);
    fs.mkdirSync(subDir, { recursive: true });
    const filePath = path.join(subDir, safeName);
    fs.writeFileSync(filePath, Buffer.from(base64, "base64"));
    return { filePath, cleanupTarget: subDir };
  }
  const ext = extForMime(mime, kind === "audio" ? ".mp3" : kind === "video" ? ".mp4" : ".bin");
  const filePath = path.join(dir, `${kind}-${crypto.randomBytes(6).toString("hex")}${ext}`);
  fs.writeFileSync(filePath, Buffer.from(base64, "base64"));
  return { filePath, cleanupTarget: filePath };
}

export function resolveIcqqOutboundMediaMode(
  config: Pick<IcqqEndpointConfig, "outboundMedia">,
): IcqqOutboundMediaMode {
  if (config.outboundMedia === "base64" || config.outboundMedia === "file") {
    return config.outboundMedia;
  }
  return "file";
}

/**
 * file 模式：将 canonical MediaRef（`data.media`，kind=base64 或 data: URL）物化为本机路径，
 * 并把 media 改写为 path 引用（icqq 客户端直接读盘）。
 * base64 模式：不改动（由 native Sendable projection 生成 base64:// file）。
 */
export interface PreparedIcqqOutboundMedia {
  readonly content: SendContent;
  dispose(): void;
}

export function prepareIcqqOutboundMedia(
  content: SendContent,
  mode: IcqqOutboundMediaMode = "file",
): PreparedIcqqOutboundMedia {
  if (mode === "base64") return { content, dispose() {} };

  const cleanupTargets: string[] = [];
  const inputWasArray = Array.isArray(content);
  const segments = Array.isArray(content) ? content : [content];
  const materialized = segments.map((seg) => {
    if (typeof seg === "string") return seg;
    const { type, data } = seg as MessageSegment;
    if (!data || typeof data !== "object") return seg;
    if (type !== "image" && type !== "record" && type !== "audio" && type !== "video" && type !== "file") {
      return seg;
    }
    const d = data as Record<string, unknown>;
    const media = d.media;
    let b64 = "";
    let mime = "";
    if (isMediaRef(media) && media.kind === "base64") {
      const dataMatch = DATA_URL_BASE64_RE.exec(media.value);
      if (dataMatch) {
        b64 = dataMatch[2]!;
        mime = (media.mime_type || dataMatch[1] || "").toLowerCase();
      } else {
        b64 = media.value.replace(/^base64:\/\//i, "");
        mime = (media.mime_type ?? "").toLowerCase();
      }
    } else if (isMediaRef(media) && media.kind === "url") {
      const dataMatch = DATA_URL_BASE64_RE.exec(media.value);
      if (dataMatch) {
        b64 = dataMatch[2]!;
        mime = (media.mime_type || dataMatch[1] || "").toLowerCase();
      }
    } else if (typeof d.file === "string" && d.file.startsWith("base64://")) {
      b64 = d.file.slice("base64://".length);
    } else if (typeof d.file === "string") {
      const dataMatch = DATA_URL_BASE64_RE.exec(d.file);
      if (dataMatch) {
        b64 = dataMatch[2]!;
        mime = (dataMatch[1] ?? "").toLowerCase();
      }
    }
    if (!b64) return seg;

    const requestedName = type === "file"
      ? (sanitizeSpoolFilename(d.name)
        ?? sanitizeSpoolFilename(d.filename)
        ?? sanitizeSpoolFilename(d.file_name)
        ?? sanitizeSpoolFilename(d.fileName)
        ?? (isMediaRef(media) ? sanitizeSpoolFilename(media.file_name) : undefined))
      : undefined;

    const fallbackMime = type === "image"
      ? "image/jpeg"
      : type === "video"
        ? "video/mp4"
        : type === "file"
          ? "application/octet-stream"
          : "audio/mpeg";
    const { filePath, cleanupTarget } = spoolBase64ToFile(
      b64,
      mime || fallbackMime,
      type === "record" || type === "audio" ? "audio" : type,
      requestedName,
    );
    cleanupTargets.push(cleanupTarget);
    const legacyInlineFile = typeof d.file === "string"
      && (d.file.startsWith("base64://") || DATA_URL_BASE64_RE.test(d.file));
    return {
      type,
      data: {
        ...d,
        ...(requestedName && !d.name ? { name: requestedName } : {}),
        ...(legacyInlineFile ? { file: filePath } : {}),
        media: {
          kind: "path",
          value: filePath,
          ...(mime ? { mime_type: mime } : {}),
          ...(requestedName ? { file_name: requestedName } : {}),
        },
      },
    } as MessageSegment;
  });
  return {
    content: inputWasArray ? materialized : materialized[0]!,
    dispose() {
      for (const target of cleanupTargets) fs.rmSync(target, { recursive: true, force: true });
    },
  };
}

const REMOTE_MEDIA_TYPES = new Set(["image", "record", "audio", "video", "file"]);

/**
 * `@icqqjs/icqq` downloads an http(s) media `file` on this host before uploading it. A URL MediaRef is
 * therefore downloaded here first, through core `fetchOutboundMedia` (public HTTPS only, pinned DNS,
 * every redirect checked, size and time bounded), and handed to the SDK as base64; a refused URL
 * becomes a notice text segment and the rest of the message is still sent (#1250 第 46 批).
 */
export async function fetchIcqqRemoteMedia(
  content: SendContent,
  { fetchMedia = fetchOutboundMedia, signal }: { readonly fetchMedia?: OutboundMediaFetcher; readonly signal?: AbortSignal } = {},
): Promise<SendContent> {
  if (!Array.isArray(content)) {
    const [single] = await fetchIcqqRemoteMediaList([content as MessageSegment | string], fetchMedia, signal);
    return single as SendContent;
  }
  return await fetchIcqqRemoteMediaList(content as Array<MessageSegment | string>, fetchMedia, signal) as SendContent;
}

async function fetchIcqqRemoteMediaList(
  segments: Array<MessageSegment | string>,
  fetchMedia: OutboundMediaFetcher,
  signal: AbortSignal | undefined,
): Promise<Array<MessageSegment | string>> {
  const out: Array<MessageSegment | string> = [];
  for (const seg of segments) {
    if (typeof seg === "string" || !seg || typeof seg !== "object") { out.push(seg); continue; }
    const { type, data } = seg as MessageSegment;
    const d = (data ?? {}) as Record<string, unknown>;
    const media = d.media;
    if (!REMOTE_MEDIA_TYPES.has(type) || !isMediaRef(media) || !/^https?:\/\//iu.test(media.value) || media.kind === "base64") {
      out.push(seg);
      continue;
    }
    try {
      const fetched = await fetchMedia(media.value, { ...(signal ? { signal } : {}), source: "icqq" });
      const mime = media.mime_type ?? fetched.mimeType;
      out.push({
        type,
        data: { ...d, media: { ...media, kind: "base64", value: fetched.bytes.toString("base64"), ...(mime ? { mime_type: mime } : {}) } },
      } as MessageSegment);
    } catch (error) {
      if (!isOutboundMediaRefused(error)) throw error;
      out.push({ type: "text", data: { text: outboundMediaNotice(type) } } as MessageSegment);
    }
  }
  return out;
}
