import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
import { createTranslator, type Locale } from 'zhin.js/i18n';
/**
 * WeCom (企业微信) protocol helpers — no legacy Adapter/Endpoint / segment-mapper.
 * Canonicalization is owned by gateway/core before endpoint.send.
 */

import { createHash, createDecipheriv, timingSafeEqual } from 'node:crypto';
import type { ConversationRef } from '@zhin.js/im';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface WecomEndpointConfig extends EndpointProfileConfiguration {
  readonly id: string;
  readonly corpId: string;
  readonly agentId: string;
  readonly agentSecret: string;
  readonly token: string;
  readonly encodingAESKey: string;
  readonly webhookPath?: string;
  readonly apiBaseUrl?: string;
}

export interface ResolvedWecomConfig {
  readonly context: 'wecom';
  readonly id: string;
  readonly corpId: string;
  readonly agentId: string;
  readonly agentSecret: string;
  readonly token: string;
  readonly encodingAESKey: string;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
}

export interface WecomMessage {
  /** Complete decrypted callback XML; preserved before field projection. */
  readonly rawXml?: string;
  readonly ToUserName: string;
  readonly FromUserName: string;
  readonly CreateTime: number;
  readonly MsgType: 'text' | 'image' | 'voice' | 'video' | 'shortvideo' | 'location' | 'link' | 'event' | string;
  readonly Content?: string;
  readonly MsgId?: string;
  readonly PicUrl?: string;
  readonly MediaId?: string;
  readonly ThumbMediaId?: string;
  readonly Format?: string;
  readonly Recognition?: string;
  readonly Location_X?: string;
  readonly Location_Y?: string;
  readonly Scale?: string;
  readonly Label?: string;
  readonly Title?: string;
  readonly Description?: string;
  readonly Url?: string;
  readonly Event?: string;
  readonly EventKey?: string;
  readonly AgentID?: string;
}

export interface AccessToken {
  access_token: string;
  expires_in: number;
  timestamp: number;
}

export interface WecomApiResponse {
  readonly errcode: number;
  readonly errmsg?: string;
  readonly access_token?: string;
  readonly expires_in?: number;
  readonly msgid?: string;
  readonly userlist?: unknown[];
  readonly department?: unknown[];
  readonly [key: string]: unknown;
}

export interface WecomWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export interface WecomSendBody {
  readonly msgtype: string;
  readonly data: Record<string, unknown>;
}

export function resolveWecomConfig(config: WecomEndpointConfig): ResolvedWecomConfig {
  const id = requiredEndpointField(config.id, 'id');
  const corpId = requiredEndpointField(config.corpId, 'corpId');
  const agentId = requiredEndpointField(config.agentId, 'agentId');
  const agentSecret = requiredEndpointField(config.agentSecret, 'agentSecret');
  const token = requiredEndpointField(config.token, 'token');
  const encodingAESKey = requiredEndpointField(config.encodingAESKey, 'encodingAESKey');
  return {
    context: 'wecom',
    id,
    corpId,
    agentId,
    agentSecret,
    token,
    encodingAESKey,
    webhookPath: normalizeWebhookPath(
      optionalEndpointField(config.webhookPath) ?? '/wecom/callback',
    ),
    apiBaseUrl: optionalEndpointField(config.apiBaseUrl) ?? 'https://qyapi.weixin.qq.com',
  };
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'corpId' | 'agentId' | 'agentSecret' | 'token' | 'encodingAESKey',
): string {
  const resolved = optionalEndpointField(value);
  if (!resolved) {
    throw new TypeError(`WeCom endpoint requires a non-empty ${field}`);
  }
  return resolved;
}

function optionalEndpointField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function normalizeWebhookPath(path: string): string {
  const trimmed = path.trim() || '/wecom/callback';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function queryParam(value: string | null | undefined): string {
  return value ?? '';
}

/** URL 查询里的 Base64 可能把 `+` 解码成空格 */
export function normalizeEchostrParam(echostr: string): string {
  return echostr.replace(/ /g, '+');
}

export function getAesKey(encodingAESKey: string): Buffer {
  const aesKey = Buffer.from(`${encodingAESKey}=`, 'base64');
  if (aesKey.length !== 32) {
    throw new Error(`encodingAESKey must produce a 32-byte key, got ${aesKey.length} bytes`);
  }
  return aesKey;
}

export function verifySignature(
  token: string,
  timestamp: string,
  nonce: string,
  encrypt: string,
  signature: string,
): boolean {
  try {
    const hash = createHash('sha1')
      .update([token, timestamp, nonce, encrypt].sort().join(''))
      .digest('hex');
    const a = Buffer.from(hash);
    const b = Buffer.from(signature);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function decryptMessage(
  encrypted: string,
  encodingAESKey: string,
  corpId: string,
): string | null {
  try {
    const aesKey = getAesKey(encodingAESKey);
    const buf = Buffer.from(encrypted, 'base64');
    const iv = aesKey.subarray(0, 16);
    const decipher = createDecipheriv('aes-256-cbc', aesKey, iv);
    decipher.setAutoPadding(false);
    const decrypted = Buffer.concat([decipher.update(buf), decipher.final()]);
    const pad = decrypted[decrypted.length - 1]!;
    const content = decrypted.subarray(0, decrypted.length - pad);
    const msgLen = content.readUInt32BE(16);
    const msg = content.subarray(20, 20 + msgLen).toString('utf8');
    const extractedCorpId = content.subarray(20 + msgLen).toString('utf8');
    if (extractedCorpId !== corpId) return null;
    return msg;
  } catch {
    return null;
  }
}

export function extractEncryptFromXml(xml: string): string | null {
  const match = xml.match(/<Encrypt><!\[CDATA\[([^[\]]+)\]\]><\/Encrypt>/);
  return match?.[1] ?? null;
}

export function parseXmlMessage(xml: string): WecomMessage | null {
  try {
    const get = (tag: string): string | undefined => {
      const m = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`))
        || xml.match(new RegExp(`<${tag}>([^<]*)<\\/${tag}>`));
      return m ? m[1] : undefined;
    };
    const msgType = get('MsgType');
    if (!msgType) return null;

    const msg: WecomMessage = {
      rawXml: xml,
      ToUserName: get('ToUserName') || '',
      FromUserName: get('FromUserName') || '',
      CreateTime: Number(get('CreateTime') || Math.floor(Date.now() / 1000)),
      MsgType: msgType,
      MsgId: get('MsgId'),
      AgentID: get('AgentID'),
      Content: get('Content'),
      PicUrl: get('PicUrl'),
      MediaId: get('MediaId'),
      ThumbMediaId: get('ThumbMediaId'),
      Format: get('Format'),
      Recognition: get('Recognition'),
      Location_X: get('Location_X'),
      Location_Y: get('Location_Y'),
      Scale: get('Scale'),
      Label: get('Label'),
      Title: get('Title'),
      Description: get('Description'),
      Url: get('Url'),
      Event: get('Event'),
      EventKey: get('EventKey'),
    };
    return msg;
  } catch {
    return null;
  }
}

/** Build inbound text for OutboundMessageService.receive. */
export function formatInboundContent(msg: WecomMessage): string {
  switch (msg.MsgType) {
    case 'text':
      return msg.Content || '(空消息)';
    case 'image':
      return msg.PicUrl ? `[image: ${msg.PicUrl}]` : '[image]';
    case 'voice':
      return msg.Recognition
        ? msg.Recognition
        : `[voice${msg.Format ? `: ${msg.Format}` : ''}]`;
    case 'video':
    case 'shortvideo':
      return '[video]';
    case 'location':
      return `[位置] ${msg.Label || ''} (${msg.Location_X}, ${msg.Location_Y})`.trim();
    case 'link':
      return `[link: ${msg.Title ?? ''}${msg.Url ? ` ${msg.Url}` : ''}]`;
    case 'event':
      return `[事件] ${msg.Event || ''} ${msg.EventKey || ''}`.trim();
    default:
      return `[不支持的消息类型: ${msg.MsgType}]`;
  }
}

export function resolveChatType(fromUserName: string): 'group' | 'private' {
  return fromUserName.endsWith('@chatroom') ? 'group' : 'private';
}

/**
 * 入站归一化 → ConversationRef：WeCom 无 guild/channel 容器概念，
 * `@chatroom` 群会话 → kind 'group'，其余（应用消息/单聊）→ kind 'private'。
 */
export function wecomInboundConversation(endpointKey: string, msg: WecomMessage): ConversationRef {
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind: resolveChatType(msg.FromUserName),
    id: msg.FromUserName,
  };
}

/**
 * Wire-encode an already-rendered outbound payload into WeCom message/send body parts.
 */
const outboundMessages = createTranslator({ "zh-CN": localeZhCN.protocol, en: localeEn.protocol });

/** Text is never a mention, only a `mention` segment is; the word joiner is invisible. */
function literalText(text: string): string {
  return text.replace(/<(?=@)/g, '<\u2060');
}

export function formatOutboundBody(payload: unknown, locale?: Locale): WecomSendBody {
  if (typeof payload === 'string') {
    return { msgtype: 'text', data: { content: literalText(payload) } };
  }
  if (!Array.isArray(payload)) {
    return { msgtype: 'text', data: { content: literalText(String(payload ?? '')) } };
  }

  const textParts: string[] = [];
  // Text between two mentions is one run.
  let run = '';
  const flushRun = (): void => {
    if (run) textParts.push(literalText(run));
    run = '';
  };
  let hasMedia = false;
  let mediaType = '';
  let mediaData: Record<string, unknown> | null = null;

  for (const item of payload) {
    if (typeof item === 'string') {
      run += item;
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const seg = item as WecomWireSegment;
    const data = seg.data ?? {};
    switch (seg.type) {
      case 'text':
        run += String(data.content ?? data.text ?? '');
        break;
      case 'at':
      case 'mention': {
        const userId = data.target ?? data.id ?? data.userId;
        if (userId) {
          flushRun();
          textParts.push(`<@${String(userId).replace(/[<>\s]/g, '')}>`);
        }
        break;
      }
      case 'image':
        if (!hasMedia) {
          hasMedia = true;
          mediaType = 'image';
          // media_id 由 endpoint 的 #materializeOutboundMedia 物化写入（内部 wire）。
          mediaData = { media_id: data.media_id };
        }
        break;
      case 'markdown':
        if (!hasMedia) {
          hasMedia = true;
          mediaType = 'markdown';
          mediaData = { content: String(data.content || data.text || '').replace(/<(?=@all)/gi, '<\u2060') };
        }
        break;
      case 'link':
        if (!hasMedia) {
          hasMedia = true;
          mediaType = 'news';
          mediaData = {
            articles: [{
              title: data.title || outboundMessages(locale)('link'),
              description: data.text || data.content || '',
              url: data.url,
              picurl: data.picUrl,
            }],
          };
        }
        break;
      default:
        break;
    }
  }

  flushRun();
  if (hasMedia && mediaData) {
    return { msgtype: mediaType, data: mediaData };
  }
  return { msgtype: 'text', data: { content: textParts.join('') } };
}

export function buildSendRequestBody(
  targetId: string,
  content: WecomSendBody,
  agentId: string | number,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    msgtype: content.msgtype,
    agentid: agentId,
    [content.msgtype]: content.data,
  };
  if (targetId.endsWith('@chatroom')) {
    body.chatid = targetId;
  } else {
    body.touser = targetId;
  }
  return body;
}

