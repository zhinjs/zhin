import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * Email SMTP/IMAP helpers (no legacy Adapter/Endpoint / segment-mapper).
 * Canonicalization is owned by gateway/core before endpoint.send.
 */

import type { Attachment } from 'mailparser';
import {
  fetchOutboundMedia,
  htmlToFallbackText,
  htmlToPlainTextWithBlockBreaks,
  isOutboundMediaRefused,
  outboundMediaNotice,
  type OutboundMediaFetcher,
} from '@zhin.js/core';
import { EndpointDeliveryError, isMediaRef, type MediaRef, type ConversationRef } from '@zhin.js/im';
import { randomUUID } from 'node:crypto';
import { decodeHTML } from 'entities';
import { escapeMailHtml, renderMailMarkdown } from './rich-mail.js';
import type { Segment } from '@zhin.js/core/runtime';
import { DEFAULT_EMAIL_SDK_LOG_LEVEL, EMAIL_SDK_LOG_LEVELS, isEmailSdkLogLevel, type EmailSdkLogLevel } from './sdk-logger.js';


export interface SmtpConfig {
  readonly host: string;
  /** TLS SNI 与证书校验域名，独立于 TCP 连接 host。 */
  readonly serverName?: string;
  readonly port: number;
  readonly secure: boolean;
  readonly auth: {
    readonly user: string;
    readonly pass: string;
  };
}

export interface ImapConfig {
  readonly host: string;
  /** TLS SNI 与证书校验域名，独立于 TCP 连接 host。 */
  readonly serverName?: string;
  readonly port: number;
  readonly tls: boolean;
  readonly user: string;
  readonly password: string;
  readonly checkInterval?: number;
  /** IMAP 断线重连基础间隔（指数退避基数），毫秒。 */
  readonly reconnectInterval?: number;
  readonly mailbox?: string;
  readonly markSeen?: boolean;
}

export interface EmailAttachmentsConfig {
  readonly enabled: boolean;
  readonly downloadPath?: string;
  readonly maxFileSize?: number;
  readonly allowedTypes?: readonly string[];
}

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface EmailEndpointConfig extends EndpointProfileConfiguration {
  readonly id: string;
  readonly smtp: SmtpConfig;
  readonly imap: ImapConfig;
  readonly attachments?: EmailAttachmentsConfig;
  /** Level of SMTP/IMAP protocol transport logs (`off` / `error` / `warn` / `info` / `debug`, default `off`). */
  readonly logLevel?: EmailSdkLogLevel;
  readonly commandPrefix?: string;
}

export interface ResolvedEmailConfig {
  readonly context: 'email';
  readonly id: string;
  readonly smtp: SmtpConfig;
  readonly imap: Required<Pick<ImapConfig, 'checkInterval' | 'reconnectInterval' | 'mailbox' | 'markSeen'>> & ImapConfig;
  readonly attachments?: {
    readonly enabled: boolean;
    readonly downloadPath: string;
    readonly maxFileSize: number;
    readonly allowedTypes?: readonly string[];
  };
  readonly logLevel?: EmailSdkLogLevel;
}

export interface EmailMessage {
  readonly messageId: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly attachments: readonly Attachment[];
  readonly date: Date;
  readonly uid: number;
}

export interface EmailWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export function resolveEmailConfig(config: EmailEndpointConfig): ResolvedEmailConfig {
  const id = requiredEndpointField(config.id, 'id');
  const smtp = config.smtp;
  const imap = config.imap;
  if (!smtp?.host || !smtp.auth?.user || !imap?.host || !imap.user) {
    throw new TypeError(
      'Email endpoint requires complete smtp and imap configuration',
    );
  }
  for (const [name, value] of [['smtp.serverName', smtp.serverName], ['imap.serverName', imap.serverName]] as const) {
    if (value !== undefined && (typeof value !== 'string' || !value.trim() || /[\s/:@?#]/.test(value))) {
      throw new TypeError(`Email ${name} requires a non-empty TLS hostname`);
    }
  }
  const attachmentsSource = config.attachments;
  const attachments = attachmentsSource?.enabled
    ? {
      enabled: true as const,
      downloadPath: attachmentsSource.downloadPath || './downloads/email',
      maxFileSize: Math.max(attachmentsSource.maxFileSize || 10 * 1024 * 1024, 1),
      allowedTypes: attachmentsSource.allowedTypes,
    }
    : undefined;
  if (config.logLevel !== undefined && !isEmailSdkLogLevel(config.logLevel)) {
    throw new TypeError(`Email logLevel must be one of ${EMAIL_SDK_LOG_LEVELS.join(', ')}`);
  }
  const logLevel = config.logLevel ?? DEFAULT_EMAIL_SDK_LOG_LEVEL;
  return {
    context: 'email',
    id,
    smtp,
    imap: {
      ...imap,
      // 数值下限：0/负数会导致 setInterval(0) 风暴
      checkInterval: Math.max(imap.checkInterval ?? 60_000, 1_000),
      reconnectInterval: Math.max(imap.reconnectInterval ?? 5_000, 1_000),
      mailbox: imap.mailbox ?? 'INBOX',
      markSeen: imap.markSeen !== false,
    },
    attachments,
    logLevel,
  };
}

function requiredEndpointField(value: unknown, field: 'id'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Email endpoint requires a non-empty ${field}`);
  }
  return value.trim();
}

const MAX_HTML_TEXT_INPUT = 2 * 1024 * 1024;

/** Drops `<head>` blocks, whose title and metadata are not part of the body. */
function removeHeadBlocks(html: string): string {
  const open = /<head(?=[\s>])/gi;
  const close = /<\/head\s*>/gi;
  let out = '';
  let from = 0;
  for (let start = open.exec(html); start; start = open.exec(html)) {
    close.lastIndex = open.lastIndex;
    if (!close.exec(html)) break;
    out += html.slice(from, start.index);
    from = open.lastIndex = close.lastIndex;
  }
  return out + html.slice(from);
}

/**
 * Received HTML → readable text. The sender controls the input, so every step takes time proportional
 * to its length, whatever the nesting.
 */
export function htmlToText(html: string): string {
  const body = removeHeadBlocks(html)
    // The shared converter drops these with their content, but some senders wrap the whole mail in one.
    .replace(/<(\/?)(?:form|nav)(?=[\s>])/gi, '<$1div')
    // Inlined images would use up the input limit before the text after them is reached.
    .replace(/data:[\w.+/-]{1,100};base64,[A-Za-z0-9+/=]+/g, '')
    .slice(0, MAX_HTML_TEXT_INPUT)
    // The shared converter knows only the basic entities. Anything that would decode to markup stays as it is.
    .replace(/&[a-z][a-z0-9]{1,31};/gi, (entity) => {
      const decoded = decodeHTML(entity);
      return /[<>&"'\u00a0]/.test(decoded) ? entity : decoded;
    });
  return htmlToFallbackText(body);
}

export function addressListText(addr: unknown): string[] {
  if (!addr) return [];
  if (Array.isArray(addr)) {
    return addr.map((item) => addressText(item));
  }
  return [addressText(addr)];
}

function addressText(addr: unknown): string {
  if (!addr || typeof addr !== 'object') return String(addr ?? '');
  const record = addr as { text?: string; address?: string };
  return record.text || record.address || String(addr);
}

export function parseEmailMessage(
  parsed: {
    messageId?: string;
    from?: unknown;
    to?: unknown;
    cc?: unknown;
    bcc?: unknown;
    subject?: string;
    text?: string;
    html?: string | false;
    attachments?: Attachment[];
    date?: Date;
  },
  uid: number,
): EmailMessage {
  const sender = parsed.from as { value?: Array<{ address?: string }> } | undefined;
  const senderText = parsed.from ? addressListText(parsed.from)[0] || '' : '';
  const senderAddress = sender?.value?.[0]?.address || senderText.match(/<([^<>]+)>/)?.[1] || senderText;
  return {
    messageId: parsed.messageId || '',
    from: senderAddress.trim(),
    to: addressListText(parsed.to),
    cc: addressListText(parsed.cc),
    bcc: addressListText(parsed.bcc),
    subject: parsed.subject || '',
    text: parsed.text || '',
    html: parsed.html ? String(parsed.html) : '',
    attachments: parsed.attachments || [],
    date: parsed.date || new Date(),
    uid,
  };
}

/** Build inbound text for OutboundMessageService.receive (gateway owns reply routing). */
export function formatInboundContent(email: EmailMessage): string {
  const parts: string[] = [];
  if (email.subject) parts.push(`Subject: ${email.subject}`, '');
  if (email.text) {
    parts.push(email.text);
  } else if (email.html) {
    const fromHtml = htmlToText(email.html);
    if (fromHtml) parts.push(fromHtml);
  }
  for (const attachment of email.attachments) {
    const kind = attachment.contentType?.startsWith('image/') ? 'image' : 'file';
    const name = attachment.filename || 'attachment';
    parts.push(`[${kind}: ${name}]`);
  }
  const text = parts.join('\n').trim();
  return text || '(Empty email)';
}

/** 已落盘的入站附件（attachments.enabled 下载结果）。 */
export interface SavedEmailAttachment {
  readonly filename: string;
  readonly path: string;
  readonly contentType?: string;
  readonly size?: number;
}

/**
 * 入站邮件 → canonical Segment[]（与 formatInboundContent 纯文本视图同源双轨）。
 * 已落盘附件映射为 image/file 段，MediaRef kind=path 指向下载路径；
 * 未下载的附件（disabled / 被过滤）只保留 content 里的占位文本。
 */
export function formatInboundSegments(
  email: EmailMessage,
  savedAttachments: readonly SavedEmailAttachment[] = [],
): Segment[] {
  const out: Segment[] = [];
  const content = formatInboundContent(email);
  if (content) out.push({ type: 'text', data: { text: content } });
  for (const saved of savedAttachments) {
    const type = saved.contentType?.startsWith('image/') ? 'image' : 'file';
    out.push({
      type,
      data: {
        media: {
          kind: 'path',
          value: saved.path,
          ...(saved.contentType ? { mime_type: saved.contentType } : {}),
        },
        name: saved.filename,
        ...(type === 'image' ? { alt: saved.filename } : {}),
      },
    });
  }
  return out;
}

/**
 * 入站归一化 → ConversationRef：Email 无群/频道概念，所有入站邮件都是
 * 与发件人地址的 private 会话（id = 发件人地址）。
 */
export function emailInboundConversation(endpointKey: string, email: EmailMessage): ConversationRef {
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind: 'private',
    id: email.from,
  };
}

export function senderDisplayName(from: string): string {
  const name = from.split('<')[0]?.trim();
  return name || from;
}

/**
 * nodemailer 附件的最小形状：url/path 走 `path`（URL 由 nodemailer 拉流、
 * 本地路径读盘），base64 走 `content` + `encoding: 'base64'` 直发。
 */
export type EmailOutboundAttachment = (
  | { filename: string; path: string }
  | { filename: string; content: string; encoding: 'base64' }) & { cid?: string; contentDisposition?: 'inline' };

/**
 * image/audio/video/file 段 → nodemailer 附件（canonical MediaRef 唯一来源）：
 * - kind=url / path → attachment.path（http(s) 地址发送前由 {@link materializeRemoteMailAttachments} 下载为内容）；
 * - kind=base64 → attachment.content（data: URL 前缀剥离）；
 * - kind=file（平台不透明引用）邮件无对应概念，投递前拒绝；
 * - 缺 media 同样投递前拒绝。
 */
function mediaSegmentToAttachment(
  type: string,
  data: Record<string, unknown>,
): EmailOutboundAttachment | null {
  const media = data.media;
  if (!isMediaRef(media)) throw new EndpointDeliveryError('invalid_payload', `Email ${type} requires canonical media`, 'not_sent');
  if (media.kind === 'file') throw new EndpointDeliveryError('unsupported_operation', 'Email cannot resolve opaque platform media IDs', 'not_sent');
  const filename = attachmentFileName(type, data, media);
  if (media.kind === 'base64') {
    const value = media.value.startsWith('data:')
      ? media.value.slice(media.value.indexOf(',') + 1)
      : media.value;
    return { filename, content: value, encoding: 'base64' };
  }
  return { filename, path: media.value };
}

function attachmentFileName(
  type: string,
  data: Record<string, unknown>,
  media: MediaRef,
): string {
  if (media.file_name) return media.file_name;
  if (typeof data.name === 'string' && data.name) return data.name;
  if (typeof data.alt === 'string' && data.alt) return data.alt;
  return type === 'image' ? 'image.png' : 'file';
}

/**
 * Wire-encode an already-rendered outbound payload into nodemailer options.
 * Segment canonicalization is intentionally not done here.
 */
export function formatOutboundMail(
  payload: unknown,
  options: { readonly from: string; readonly to: string; readonly subject?: string },
): {
  from: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
  attachments?: EmailOutboundAttachment[];
} {
  const mail = {
    from: options.from,
    to: options.to,
    subject: options.subject ?? 'Message from Bot',
  };

  if (typeof payload === 'string') {
    return { ...mail, text: payload };
  }

  const segments: Array<string | EmailWireSegment> = Array.isArray(payload)
    ? payload as Array<string | EmailWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as EmailWireSegment]
      : [];

  if (segments.length === 0) {
    return {
      ...mail,
      text: payload == null ? '' : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload),
    };
  }

  const textParts: string[] = [];
  const htmlParts: string[] = [];
  const attachments: EmailOutboundAttachment[] = [];

  for (const item of segments) {
    if (typeof item === 'string') {
      textParts.push(item);
      htmlParts.push(escapeMailHtml(item).replace(/\n/g, '<br>'));
      continue;
    }
    const data = item.data ?? {};
    switch (item.type) {
      case 'text': {
        const textContent = String(data.text ?? data.content ?? '');
        textParts.push(textContent);
        htmlParts.push(escapeMailHtml(textContent).replace(/\n/g, '<br>'));
        break;
      }
      case 'markdown': {
        const html = renderMailMarkdown(String(data.content ?? data.text ?? ''));
        htmlParts.push(html);
        textParts.push(htmlToPlainTextWithBlockBreaks(html));
        break;
      }
      case 'html': {
        const html = String(data.html ?? data.content ?? '');
        htmlParts.push(html);
        textParts.push(htmlToPlainTextWithBlockBreaks(html));
        break;
      }
      case 'share': {
        let url: URL;
        try { url = new URL(String(data.url ?? '')); } catch { throw new EndpointDeliveryError('invalid_payload', 'Email share requires an HTTP(S) URL', 'not_sent'); }
        if (!['http:', 'https:'].includes(url.protocol) || typeof data.title !== 'string' || !data.title.trim()) throw new EndpointDeliveryError('invalid_payload', 'Email share requires URL and title', 'not_sent');
        // Music and app metadata have no mail form: a song reads 「🎵 title - artist」 with its cover, app config is left out.
        const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
        const music = Boolean(artist || (typeof data.audio === 'string' && data.audio) || (typeof data.platform === 'string' && data.platform));
        const title = `${music ? '🎵 ' : ''}${data.title.trim()}${artist ? ` - ${artist}` : ''}`;
        const cover = typeof data.image === 'string' && /^https?:\/\//i.test(data.image) ? data.image : '';
        const rawDescription = String(data.description ?? data.content ?? '');
        const description = rawDescription.trim() === artist ? '' : rawDescription;
        textParts.push(`${title}\n${url.href}${description ? `\n${description}` : ''}`);
        htmlParts.push(`${cover ? `<a href="${escapeMailHtml(url.href)}"><img src="${escapeMailHtml(cover)}" alt="${escapeMailHtml(data.title)}" style="display:block;max-width:240px;border-radius:8px"></a>` : ''}<a href="${escapeMailHtml(url.href)}">${escapeMailHtml(title)}</a>${description ? `<p>${escapeMailHtml(description).replace(/\n/g, '<br>')}</p>` : ''}`);
        break;
      }
      case 'reply':
        throw new EndpointDeliveryError('unsupported_operation', 'Email canonical reply is not mapped to mail threading headers', 'not_sent');
      case 'keyboard':
      case 'action':
        throw new EndpointDeliveryError('unsupported_operation', 'Email has no Bot button callback transport', 'not_sent');
      case 'image':
      case 'audio':
      case 'video':
      case 'file': {
        const attachment = mediaSegmentToAttachment(item.type, data);
        if (!attachment) throw new EndpointDeliveryError('invalid_payload', 'Email media segment has no usable attachment', 'not_sent');
        if (attachment) {
          if (item.type === 'image') {
            attachment.cid = `${randomUUID()}@zhin-mail`;
            attachment.contentDisposition = 'inline';
            htmlParts.push(`<img src="cid:${attachment.cid}" alt="${escapeMailHtml(String(data.alt ?? attachment.filename))}">`);
          }
          attachments.push(attachment);
        }
        break;
      }
      default:
        throw new EndpointDeliveryError('unsupported_operation', 'Email outbound segment is not supported', 'not_sent');
    }
  }

  return {
    ...mail,
    ...(textParts.length > 0 ? { text: textParts.join('\n') } : {}),
    ...(htmlParts.length > 0 ? { html: htmlParts.join('<br>') } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

export type OutboundMail = ReturnType<typeof formatOutboundMail>;

/**
 * nodemailer downloads an `attachment.path` that is an http(s) URL on this host. Before sending, such an
 * attachment is downloaded through core `fetchOutboundMedia` (public HTTPS only, pinned DNS, every
 * redirect checked) and attached as content; a refused URL is dropped and replaced by a notice in the
 * text and HTML bodies, and the mail is still sent (#1250 第 46 批).
 */
export async function materializeRemoteMailAttachments(
  mail: OutboundMail,
  { fetchMedia = fetchOutboundMedia, signal }: { readonly fetchMedia?: OutboundMediaFetcher; readonly signal?: AbortSignal } = {},
): Promise<OutboundMail> {
  if (!mail.attachments?.some(isRemoteAttachment)) return mail;
  const attachments: EmailOutboundAttachment[] = [];
  const notices: string[] = [];
  let html = mail.html;
  for (const attachment of mail.attachments) {
    if (!isRemoteAttachment(attachment)) { attachments.push(attachment); continue; }
    const { path: url, ...rest } = attachment;
    try {
      const { bytes } = await fetchMedia(url, { ...(signal ? { signal } : {}), source: 'email' });
      attachments.push({ ...rest, content: bytes.toString('base64'), encoding: 'base64' });
    } catch (error) {
      signal?.throwIfAborted();
      if (!isOutboundMediaRefused(error)) {
        throw new EndpointDeliveryError('media_download_failed', 'Email attachment download failed', 'not_sent', { cause: error });
      }
      const notice = outboundMediaNotice(attachment.cid ? 'image' : 'file');
      notices.push(notice);
      const tag = attachment.cid && html !== undefined ? html.indexOf(`<img src="cid:${attachment.cid}"`) : -1;
      const end = tag >= 0 ? html!.indexOf('>', tag) : -1;
      if (end >= 0) html = `${html!.slice(0, tag)}${escapeMailHtml(notice)}${html!.slice(end + 1)}`;
      else if (html !== undefined) html = `${html}<br>${escapeMailHtml(notice)}`;
    }
  }
  const text = notices.length ? [mail.text, ...notices].filter(Boolean).join('\n') : mail.text;
  const { attachments: _previous, text: _text, html: _html, ...rest } = mail;
  return {
    ...rest,
    ...(text !== undefined ? { text } : {}),
    ...(html !== undefined ? { html } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

function isRemoteAttachment(attachment: EmailOutboundAttachment): attachment is EmailOutboundAttachment & { path: string } {
  return 'path' in attachment && typeof attachment.path === 'string' && /^https?:\/\//iu.test(attachment.path);
}
