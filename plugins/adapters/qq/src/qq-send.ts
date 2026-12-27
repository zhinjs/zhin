/**
 * One QQ outbound send: passive reply when a usable source exists, active message otherwise, with
 * the fallbacks the platform's error codes allow. Shared by the websocket and webhook Endpoints.
 *
 * 1. Each message claims a passive source (explicit reply segment first, else the conversation's
 *    newest usable msg_id / event_id) with its own msg_seq.
 * 2. Source unusable (expired, over the limit, invalid id): mark it and send that message once as
 *    an active message. Never after a timeout: the first request may have been delivered.
 * 3. Markdown not allowed: resend the same message as plain text.
 * 4. Active message refused (no permission, quota, user switched it off): remember the conversation
 *    for a while and fail fast instead of calling the platform again.
 */
import { createEndpointOperation, type EndpointOperation } from 'zhin.js/adapter';
import { EndpointDeliveryError, type ConversationRef, type EndpointSendPart } from '@zhin.js/im';
import type { Sendable, SuggestPrompt } from 'qq-official-bot';
import { QQ_AT_EVERYONE, type QqOutboundElem, type QqOutboundMessage } from './outbound.js';
import { qqTextAsElement, withoutQqBroadcast } from './mention-text.js';
import { callQqHttp, qqCardSendRequest, qqHttpOf, type QqTuwenContent } from './qq-v2.js';
import {
  QQ_ACTIVE_UNAVAILABLE_CODES,
  QQ_MARKDOWN_DENIED_CODES,
  QQ_PASSIVE_SOURCE_CODES,
  type PassiveReplyGrant,
  type QqActiveMessageGate,
  type QqPassiveReplyLedger,
  type QqReplySource,
} from './passive-reply.js';
import { qqDeliveryFailure } from './delivery-error.js';
import { qqOutboundKind, resolveOutboundMessageId } from './protocol.js';
import type { QqBotTransport, QqSendOptions } from './ws.js';

export interface QqSendContext {
  readonly bot: QqBotTransport;
  readonly ledger: QqPassiveReplyLedger;
  readonly activeGate: QqActiveMessageGate;
  readonly log: (fields: Record<string, string | number | undefined>) => void;
}

type Kind = ReturnType<typeof qqOutboundKind>;
interface QqSendExecution extends QqSendContext { readonly operation: EndpointOperation; }
interface QqMessageDispatch {
  readonly kind: Kind;
  readonly id: string;
  readonly message: QqOutboundMessage;
  readonly source?: QqReplySource;
  readonly options?: QqSendOptions;
  readonly signal?: AbortSignal;
}
export interface QqMessagesRequest {
  readonly conversation: ConversationRef;
  readonly messages: readonly QqOutboundMessage[];
  /** C2C text/Markdown follow-up suggestions (qq-official-bot ≥ 1.3.6); gracefully dropped on non-C2C or media/card sends. */
  readonly suggestPrompt?: readonly (string | SuggestPrompt)[];
  readonly signal?: AbortSignal;
}


function elements(message: QqOutboundMessage): Array<string | QqOutboundElem> {
  return Array.isArray(message) ? [...message] : [message as string | QqOutboundElem];
}

/** The reply segment the payload already names, as a passive source. */
export function explicitReplySource(message: QqOutboundMessage): QqReplySource | undefined {
  for (const part of elements(message)) {
    if (typeof part === 'string' || part.type !== 'reply') continue;
    if (typeof part.data.event_id === 'string' && part.data.event_id) return { event_id: part.data.event_id };
    if (typeof part.data.id === 'string' && part.data.id) return { id: part.data.id };
  }
  return undefined;
}

/** Plain-text version of a Markdown message (buttons dropped); undefined when it has no Markdown. */
export function markdownAsText(message: QqOutboundMessage): QqOutboundMessage | undefined {
  const parts = elements(message);
  if (!parts.some(part => typeof part !== 'string' && (part.type === 'markdown' || part.type === 'keyboard' || part.type === 'button'))) return undefined;
  const text = parts.map(part => {
    if (typeof part === 'string') return part;
    if (part.type === 'text') return String(part.data.text ?? '');
    if (part.type === 'markdown') {
      const content = String(part.data.content ?? '');
      const plain = content
        // QQ has no mention of one user in plain text.
        .replace(/<qqbot-at-user id="[^"<>]{0,200}" \/>/g, '')
        .replace(/!\[[^\]\n]{0,500}\]\(([^)\s]{1,2000})\)/g, '$1')
        .replace(/\[([^\]\n]{1,500})\]\(([^)\s]{1,2000})\)/g, '$1 $2')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/(\*\*|__|~~|`)/g, '');
      // Dropping markup characters can join what they kept apart; a mention from a segment stays.
      return content.includes(QQ_AT_EVERYONE) ? plain : withoutQqBroadcast(plain);
    }
    return '';
  }).join('').trim();
  const kept = parts.filter((part): part is QqOutboundElem => typeof part !== 'string' && (part.type === 'reply' || part.type === 'at'));
  return text ? [...kept, text] : undefined;
}

function cardContent(message: QqOutboundMessage): QqTuwenContent | undefined {
  const cards = elements(message).filter((part): part is QqOutboundElem => typeof part !== 'string' && part.type === 'card');
  if (cards.length === 0) return undefined;
  const content = cards[0]?.data.content;
  if (!content || typeof content !== 'object') return undefined;
  return content as QqTuwenContent;
}

function replyReference(message: QqOutboundMessage): { readonly eventId?: string; readonly messageId?: string } {
  for (const part of elements(message)) {
    if (typeof part === 'string' || part.type !== 'reply') continue;
    if (typeof part.data.event_id === 'string' && part.data.event_id) return { eventId: part.data.event_id };
    if (typeof part.data.id === 'string' && part.data.id) return { messageId: part.data.id };
  }
  return {};
}

/** 图文卡片和 @全体成员的场景以官方文本交互、发消息文档为准，不在未记载的会话里试发。 */
export function assertQqOutboundScene(kind: Kind, message: QqOutboundMessage): void {
  if (cardContent(message) && kind !== 'private' && kind !== 'group') {
    throw new EndpointDeliveryError('unsupported_operation', 'QQ 图文卡片只支持群聊和单聊', 'not_sent');
  }
  if (qqMessageMentionsEveryone(message) && kind !== 'group' && kind !== 'channel') {
    throw new EndpointDeliveryError('unsupported_operation', 'QQ @全体成员只支持群聊和文字子频道', 'not_sent');
  }
}

export function qqMessageMentionsEveryone(message: QqOutboundMessage): boolean {
  return elements(message).some(part => {
    if (typeof part === 'string') return part.includes(QQ_AT_EVERYONE);
    if (part.type === 'at' && String(part.data.user_id ?? '') === 'all') return true;
    return part.type === 'markdown' && typeof part.data.content === 'string' && part.data.content.includes(QQ_AT_EVERYONE);
  });
}

async function postCard(bot: QqBotTransport, { kind, id, message, source, options, signal }: QqMessageDispatch): Promise<unknown> {
  const content = cardContent(message);
  if (!content || (kind !== 'private' && kind !== 'group')) {
    throw new EndpointDeliveryError('unsupported_operation', 'QQ 图文卡片只支持群聊和单聊', 'not_sent');
  }
  const reply = replyReference(message);
  const eventId = source && 'event_id' in source ? source.event_id : reply.eventId;
  const request = qqCardSendRequest({
    kind,
    targetId: id,
    content,
    ...(source && 'id' in source ? { msgId: source.id } : {}),
    ...(eventId ? { eventId } : {}),
    ...(options?.msgSeq !== undefined ? { msgSeq: options.msgSeq } : {}),
    ...(reply.messageId ? { referenceMessageId: reply.messageId } : {}),
  });
  return callQqHttp(qqHttpOf(bot), request, signal);
}

function dispatch(bot: QqBotTransport, dispatching: QqMessageDispatch): Promise<unknown> {
  if (cardContent(dispatching.message)) return postCard(bot, dispatching);
  const { kind, id, source, options } = dispatching;
  const message = qqTextAsElement(dispatching.message);
  switch (kind) {
    case 'private': return bot.sendPrivateMessage(id, message as Sendable, source, options);
    case 'group': return bot.sendGroupMessage(id, message as Sendable, source, options);
    case 'channel': return bot.sendGuildMessage(id, message as Sendable, source, options);
    case 'direct':
      if (!bot.sendDirectMessage) throw new Error('QQ direct message not supported by transport');
      return bot.sendDirectMessage(id, message as Sendable, source, options);
  }
}

function platformCode(error: unknown): number | undefined {
  return qqDeliveryFailure(error).diagnostic.platformCode;
}

/** Whether `message` is eligible for C2C `suggestPrompt` (plain text or Markdown only, no media/card). */
function supportsSuggestPrompt(kind: Kind, message: QqOutboundMessage): boolean {
  if (kind !== 'private' || cardContent(message)) return false;
  return elements(message).every((part) => typeof part === 'string'
    || part.type === 'text'
    || part.type === 'markdown'
    || part.type === 'reply'
    || part.type === 'keyboard'
    || part.type === 'button');
}

function buildSendOptions(msgSeq: number | undefined, suggestPrompt: readonly (string | SuggestPrompt)[] | undefined): QqSendOptions | undefined {
  const hasSeq = msgSeq !== undefined;
  const hasSuggest = Array.isArray(suggestPrompt) && suggestPrompt.length > 0;
  if (!hasSeq && !hasSuggest) return undefined;
  return {
    ...(hasSeq ? { msgSeq } : {}),
    ...(hasSuggest ? { suggestPrompt } : {}),
  };
}

/** Sends one message, passive if possible; returns the platform result. */
async function sendOne(context: QqSendExecution, { kind, id, message, options }: QqMessageDispatch): Promise<unknown> {
  assertQqOutboundScene(kind, message);
  const suggestPrompt = options?.suggestPrompt?.length && supportsSuggestPrompt(kind, message)
    ? options.suggestPrompt
    : undefined;
  const passive = (body: QqOutboundMessage, grant: PassiveReplyGrant) =>
    context.operation.run(() => dispatch(context.bot, {
      kind,
      id,
      message: body,
      source: grant.source,
      options: buildSendOptions(grant.msgSeq, supportsSuggestPrompt(kind, body) ? suggestPrompt : undefined),
      signal: context.operation.signal,
    }));
  const active = async (body: QqOutboundMessage): Promise<unknown> => {
    if (context.activeGate.blocked(kind, id)) {
      throw new EndpointDeliveryError('platform_rejected', 'QQ active messages are unavailable for this conversation', 'not_sent');
    }
    try {
      return await context.operation.run(() => dispatch(context.bot, {
        kind,
        id,
        message: body,
        options: buildSendOptions(undefined, supportsSuggestPrompt(kind, body) ? suggestPrompt : undefined),
        signal: context.operation.signal,
      }));
    } catch (error) {
      const code = platformCode(error);
      if (code !== undefined && QQ_ACTIVE_UNAVAILABLE_CODES.has(code) && context.activeGate.block(kind, id)) {
        context.log({ op: 'qq_active_unavailable', target: `${kind}:${id}`, platformCode: code });
      }
      throw error;
    }
  };
  /** Markdown refused: the same message once more as plain text, under a fresh msg_seq when passive. */
  const asText = (error: unknown, previous: PassiveReplyGrant | undefined): Promise<unknown> => {
    const code = platformCode(error);
    const text = code !== undefined && QQ_MARKDOWN_DENIED_CODES.has(code) ? markdownAsText(message) : undefined;
    if (!text) throw error;
    context.log({ op: 'qq_markdown_denied_as_text', target: `${kind}:${id}`, platformCode: code });
    const retry = previous ? context.ledger.acquire(kind, id, previous.source) : undefined;
    return retry ? passive(text, retry) : active(text);
  };
  const activeOrText = (body: QqOutboundMessage) => active(body).catch((error: unknown) => asText(error, undefined));

  const grant = context.ledger.acquire(kind, id, explicitReplySource(message));
  if (!grant) return activeOrText(message);
  try {
    return await passive(message, grant);
  } catch (error) {
    const code = platformCode(error);
    if (code !== undefined && QQ_PASSIVE_SOURCE_CODES.has(code)) {
      context.ledger.exhaust(kind, id, grant.source);
      context.log({ op: 'qq_passive_source_unusable', target: `${kind}:${id}`, platformCode: code });
      return activeOrText(message);
    }
    // Anything else, including a timeout (outcome unknown), is not retried as an active message.
    return asText(error, grant);
  }
}

/** Sends every message of one delivery in order; returns the last platform result. */
export async function sendQqMessages(context: QqSendContext, { conversation, messages, suggestPrompt, signal }: QqMessagesRequest): Promise<unknown> {
  const kind = qqOutboundKind(conversation);
  const execution = { ...context, operation: createEndpointOperation({ signal, singleAttempt: true }) };
  const parts: EndpointSendPart[] = [];
  let result: unknown;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    const isLast = index === messages.length - 1;
    try {
      result = await sendOne(execution, {
        kind,
        id: conversation.id,
        message,
        ...(isLast && suggestPrompt?.length ? { options: { suggestPrompt } } : {}),
      });
    } catch (error) {
      if (parts.length > 0) {
        throw new EndpointDeliveryError(
          'partial_delivery',
          `QQ completed ${parts.length} of ${messages.length} message sends`,
          'unknown',
          { cause: error, parts },
        );
      }
      throw error;
    }
    let messageId: string | undefined;
    try {
      messageId = `${kind}-${conversation.id}:${resolveOutboundMessageId(result)}`;
    } catch (error) {
      if (parts.length > 0) {
        throw new EndpointDeliveryError(
          'partial_delivery',
          `QQ completed ${parts.length} of ${messages.length} message sends`,
          'unknown',
          { cause: error, parts },
        );
      }
      // Keep an unconfirmed part slot when the first send lacked a resolvable message id.
    }
    parts.push(messageId ? { messageId } : {});
  }
  return result;
}
