import { readFile } from 'node:fs/promises';
import type { Sendable } from 'kook-client';
import { EndpointDeliveryError, isMediaRef, type MessageRef } from '@zhin.js/im';
import { fetchOutboundMedia, isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import { createEndpointOperation, endpointUnreachableError, type EndpointRecallRequest, type EndpointSendRequest } from 'zhin.js/adapter';
import { formatOutboundKmarkdown } from './protocol.js';
import type { KookClientTransport } from './ws.js';
import { outboundMessages as t } from './i18n.js';

export interface KookOutboundOptions {
  /** Downloads outbound media URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

/**
 * Native cards preserve mixed text/images; SDK's ordinary segments stop at first media.
 * A card image URL is downloaded here and re-uploaded, only through core `fetchOutboundMedia`; a refused
 * URL becomes a notice section and the rest of the card is still sent (#1250 第 46 批).
 */
export async function sendKookOutbound(
  client: KookClientTransport,
  { conversation, payload, locale, signal }: EndpointSendRequest,
  { fetchMedia = fetchOutboundMedia }: KookOutboundOptions = {},
): Promise<string> {
  const operation = createEndpointOperation({ signal, singleAttempt: true });
  try {
    const items = Array.isArray(payload) ? payload : payload && typeof payload === 'object' ? [payload] : [payload];
    let quote: { message_id: string } | undefined;
    const modules: unknown[] = [];
    let hasImage = false;
    let hasCard = false;
    for (const item of items) {
      if (item && typeof item === 'object' && item.type === 'reply') {
        if (typeof item.data?.message_id === 'string' && item.data.message_id.trim()) quote = { message_id: item.data.message_id };
        continue;
      }
      if (item && typeof item === 'object' && item.type === 'keyboard') {
        hasCard = true;
        const rows = item.data?.rows;
        if (!Array.isArray(rows) || !rows.length) throw new EndpointDeliveryError('invalid_payload', 'KOOK keyboard requires button rows', 'not_sent');
        for (const row of rows) {
          if (!Array.isArray(row) || !row.length) throw new EndpointDeliveryError('invalid_payload', 'KOOK button rows require at least one button', 'not_sent');
          const elements = row.map(button => {
            if (!button || typeof button !== 'object' || typeof button.label !== 'string' || !button.label.trim() || typeof button.payload !== 'string' || !button.payload) throw new EndpointDeliveryError('invalid_payload', 'KOOK buttons require label and payload', 'not_sent');
            if (button.mode === 'command') throw new EndpointDeliveryError('unsupported_operation', 'KOOK command buttons are not implemented', 'not_sent');
            // An empty `click` is KOOK's button without any event, so a disabled one reports nothing back.
            if (button.disabled) return { type: 'button', theme: 'secondary', value: '', click: '', text: { type: 'plain-text', content: button.label } };
            return { type: 'button', theme: button.style === 'danger' ? 'danger' : button.style === 'primary' ? 'primary' : 'secondary',
              value: button.payload, click: 'return-val', text: { type: 'plain-text', content: button.label } };
          });
          // An action-group holds at most four buttons; a wider row continues in the next group.
          for (let start = 0; start < elements.length; start += 4) modules.push({ type: 'action-group', elements: elements.slice(start, start + 4) });
        }
      } else if (item && typeof item === 'object' && item.type === 'share') {
        hasCard = true;
        const data = item.data ?? {};
        let url: URL;
        try { url = new URL(data.url); } catch { throw new EndpointDeliveryError('invalid_payload', 'KOOK share requires an HTTP(S) URL', 'not_sent'); }
        if (!['http:', 'https:'].includes(url.protocol) || typeof data.title !== 'string' || !data.title.trim()) throw new EndpointDeliveryError('invalid_payload', 'KOOK share requires URL and title', 'not_sent');
        // Music and app metadata have no KOOK card form: a song reads 「🎵 title - artist」, app config is left out.
        const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
        const music = Boolean(artist || (typeof data.audio === 'string' && data.audio) || (typeof data.platform === 'string' && data.platform));
        modules.push({ type: 'section', mode: 'left', text: { type: 'plain-text', content: `${music ? '🎵 ' : ''}${data.title}${artist ? ` - ${artist}` : ''}` } });
        const description = typeof data.description === 'string' && data.description ? data.description : data.content;
        if (typeof description === 'string' && description && description.trim() !== artist) modules.push({ type: 'section', mode: 'left', text: { type: 'plain-text', content: description } });
        modules.push({ type: 'action-group', elements: [{ type: 'button', theme: 'secondary', click: 'link', value: url.href, text: { type: 'plain-text', content: t(locale)('openLink') } }] });
      } else if (item && typeof item === 'object' && item.type === 'image') {
        hasImage = true;
        const media = item.data?.media;
        if (!isMediaRef(media)) throw new EndpointDeliveryError('unsupported_media', 'KOOK image requires canonical media', 'rejected');
        let url: string;
        if (media.kind === 'file') url = media.value;
        else {
          if (!client.uploadMedia) throw new EndpointDeliveryError('unsupported_media', 'KOOK transport cannot upload images', 'rejected');
          let bytes: Buffer;
          if (media.kind === 'base64') bytes = Buffer.from(media.value.replace(/^data:[^,]*,/, ''), 'base64');
          else if (media.kind === 'path') bytes = await operation.prepare(() => readFile(media.value));
          else {
            try {
              bytes = (await operation.prepare(() => fetchMedia(media.value, { ...(signal ? { signal } : {}), source: 'kook' }))).bytes;
            } catch (error) {
              signal?.throwIfAborted();
              if (!isOutboundMediaRefused(error)) throw new EndpointDeliveryError('media_download_failed', 'KOOK media download failed', 'rejected');
              modules.push({ type: 'section', mode: 'left', text: { type: 'plain-text', content: outboundMediaNotice('image', locale) } });
              continue;
            }
          }
          try { url = await operation.prepare(() => client.uploadMedia!(bytes)); }
          catch (error) { throw endpointUnreachableError(error) ?? error; }
        }
        if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new EndpointDeliveryError('delivery_unconfirmed', 'KOOK upload returned no media URL', 'unknown');
        modules.push({ type: 'container', elements: [{ type: 'image', src: url, alt: String(item.data?.alt ?? 'image') }] });
      } else {
        if (item && typeof item === 'object' && ['file', 'audio', 'video'].includes(item.type)
          && isMediaRef(item.data?.media) && !['url', 'file'].includes(item.data.media.kind)) {
          throw new EndpointDeliveryError('unsupported_media', 'KOOK binary uploads currently support images only', 'rejected');
        }
        const text = formatOutboundKmarkdown([item], locale);
        if (text) modules.push({ type: 'section', mode: 'left', text: { type: 'kmarkdown', content: text } });
      }
    }
    const body = hasImage || hasCard ? { __isCard: true, type: 'card', theme: 'secondary', size: 'lg', modules } : formatOutboundKmarkdown(payload, locale);
    // SDK 1.0.5 implements __isCard and returns the API's msg_id; its declaration still describes Message.Ret.
    const result: unknown = conversation.kind === 'private'
      ? await operation.run(() => client.sendPrivateMsg(conversation.id, body as unknown as Sendable, quote))
      : await operation.run(() => client.sendChannelMsg(conversation.id, body as unknown as Sendable, quote));
    const id = result && typeof result === 'object' && 'msg_id' in result && result.msg_id != null ? String(result.msg_id) : '';
    if (!id.trim()) throw new EndpointDeliveryError('delivery_unconfirmed', 'KOOK did not return a real message ID', 'unknown');
    return id;
  } catch (error) {
    if (error instanceof EndpointDeliveryError) throw error;
    // Installed SDK discards HTTP metadata; its exact numerical rejection prefix is safe to recover.
    const code = error instanceof Error ? /error with code\((\d+)\):/.exec(error.message)?.[1] : undefined;
    if (code && Number(code) !== 408 && !(Number(code) >= 500 && Number(code) < 600)) throw new EndpointDeliveryError('platform_rejected', `KOOK request rejected (code=${code})`, 'rejected');
    throw new EndpointDeliveryError('delivery_unconfirmed', 'KOOK outbound outcome is unknown', 'unknown');
  }
}


/** Deletion requires the canonical conversation: KOOK has separate channel/private APIs. */
export async function recallKookMessage(client: KookClientTransport, { message, signal }: EndpointRecallRequest): Promise<void> {
  if (!message.id.trim()) throw new EndpointDeliveryError('invalid_message_id', 'KOOK recall requires a message ID', 'rejected');
  const operation = createEndpointOperation({ signal });
  try {
    let deleted: boolean;
    if (message.conversation.kind === 'private') {
      if (!client.recallPrivateMsg) throw new EndpointDeliveryError('unsupported_operation', 'KOOK transport cannot delete private messages', 'rejected');
      deleted = await operation.run(() => client.recallPrivateMsg!(message.conversation.id, message.id));
    } else {
      if (!client.recallChannelMsg) throw new EndpointDeliveryError('unsupported_operation', 'KOOK transport cannot delete channel messages', 'rejected');
      deleted = await operation.run(() => client.recallChannelMsg!(message.conversation.id, message.id));
    }
    if (deleted !== true) throw new EndpointDeliveryError('platform_rejected', 'KOOK did not confirm message deletion', 'rejected');
  } catch (error) {
    if (error instanceof EndpointDeliveryError) throw error;
    const code = error instanceof Error ? /error with code\((\d+)\):/.exec(error.message)?.[1] : undefined;
    if (code && Number(code) !== 408 && !(Number(code) >= 500 && Number(code) < 600)) throw new EndpointDeliveryError('platform_rejected', `KOOK deletion rejected (code=${code})`, 'rejected');
    throw new EndpointDeliveryError('delivery_unconfirmed', 'KOOK deletion outcome is unknown', 'unknown');
  }
}

/**
 * 消息回应（KOOK「表情回应」）：频道消息走 `/v3/message/*-reaction`，私信走 `/v3/direct-message/*-reaction`。
 * 标准表情直接传 Unicode 表情，服务器表情传其 id；删除不带 user_id 时删的是自己的回应。
 * @see https://developer.kookapp.cn/doc/http/message
 */
export async function setKookReaction(
  client: KookClientTransport,
  input: { readonly message: MessageRef; readonly emoji: string; readonly operation: 'add' | 'delete'; readonly signal?: AbortSignal },
): Promise<void> {
  const { message, emoji, operation } = input;
  if (!message.id.trim() || !emoji.trim()) throw new EndpointDeliveryError('invalid_payload', 'KOOK reaction requires a message ID and an emoji', 'not_sent');
  const scope = message.conversation.kind === 'private' ? 'direct-message' : 'message';
  const result = await createEndpointOperation({ signal: input.signal }).run(() =>
    client.request.post(`/v3/${scope}/${operation}-reaction`, { msg_id: message.id, emoji: emoji.trim() })) as unknown as { code?: unknown } | undefined;
  if (result && typeof result === 'object' && typeof result.code === 'number' && result.code !== 0) {
    throw new EndpointDeliveryError('platform_rejected', `KOOK rejected the reaction (code=${result.code})`, 'rejected');
  }
}
