import { endpointSpec, type Endpoint } from 'zhin.js/adapter';
/**
 * Discord interactions HTTP: signature → parse → admit.
 */
import { createTranslator } from 'zhin.js/i18n';
import { readTextBody, type HttpHost, type HttpRouteRegistration } from '@zhin.js/http';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  interactionToInboundMessage,
  verifyDiscordInteractionSignature,
  type DiscordInboundMessage,
  type DiscordButtonInbound,
  type ResolvedDiscordInteractionsConfig,
} from './protocol.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const logger = getLogger('discord');
const messages = createTranslator({ "zh-CN": localeZhCN.webhook, en: localeEn.webhook });

const INTERACTION_TYPE_PING = 1;
const INTERACTION_TYPE_APPLICATION_COMMAND = 2;
const INTERACTION_RESPONSE_PONG = 1;
const INTERACTION_RESPONSE_CHANNEL_MESSAGE_WITH_SOURCE = 4;
/** EPHEHEMERAL — 仅发起者可见（对齐旧 endpoint-interactions 默认响应）。 */
const INTERACTION_FLAG_EPHEMERAL = 64;

export interface DiscordInteractionsHandler extends Endpoint {
  readonly config: ResolvedDiscordInteractionsConfig;
  readonly isOpen: boolean;
  admit(msg: DiscordInboundMessage): void;
  admitButton(interaction: DiscordButtonInbound): void;
  admitPlatform(event: Record<string, unknown>): void;
}

export function registerDiscordInteractionRoutes(
  http: HttpHost,
  handler: DiscordInteractionsHandler,
): HttpRouteRegistration[] {
  const path = handler.config.interactionsPath;
  return [
    http.route('POST', path, (request) => handleDiscordInteractionRequest(request, handler), { summary: 'Discord interactions callback', tags: ['discord'] }),
  ];
}

export async function handleDiscordInteractionRequest(
  request: Request,
  handler: DiscordInteractionsHandler,
): Promise<Response> {
  try {
    const signature = request.headers.get('x-signature-ed25519') ?? '';
    const timestamp = request.headers.get('x-signature-timestamp') ?? '';
    // Oversize bodies (> 1 MiB) fail and answer 500, as before.
    const rawBody = await readTextBody(request);
    if (!signature || !timestamp) {
      return new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } });
    }
    if (!verifyDiscordInteractionSignature(
      handler.config.publicKey,
      rawBody,
      signature,
      timestamp,
    )) {
      return new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } });
    }
    const interaction = JSON.parse(rawBody) as Record<string, unknown>;
    if (!interaction || interaction.application_id !== handler.config.applicationId) {
      return new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } });
    }
    // A verified protocol challenge is not a business message and keeps its immediate ACK.
    if (interaction.type === INTERACTION_TYPE_PING) {
      if (handler.isOpen) void handler[endpointSpec].events.run(() => handler.admitPlatform(interaction))
        .catch(() => logger.debug('Protocol event dispatch did not complete'));
      return writeJson(200, { type: INTERACTION_RESPONSE_PONG });
    }
    // admit, not run (#1250 adapter-inbound-deadlock): the response is Discord's ACK, due within 3 seconds.
    // It must not wait for the dispatch it started — a whole Agent turn, possibly waiting for the next
    // interaction (a confirm card's button) — which keeps this receipt and runs on.
    return await handler[endpointSpec].events.admit(async () => {
      if (handler.isOpen) handler.admitPlatform(interaction);
      if (interaction.type === 3) {
        const data = interaction.data as { component_type?: number; custom_id?: string } | undefined;
        if (data?.component_type === 2 && typeof data.custom_id === 'string') {
          if (!handler.isOpen) { return new Response('Unavailable', { status: 503 }); }
          const message = interactionToInboundMessage(interaction);
          handler.admitButton({ event: interaction, id: message.id, customId: data.custom_id, channelId: message.channelId, channelKind: message.channelKind, userId: message.authorId, userName: message.authorName, ...(message.guildId ? { guildId: message.guildId } : {}), ...(message.threadParentId ? { threadParentId: message.threadParentId } : {}), sourceMessageId: (interaction.message as { id?: string } | undefined)?.id });
          return writeJson(200, { type: 6 });
        }
      }
      if (interaction.type === INTERACTION_TYPE_APPLICATION_COMMAND) {
        const message = interactionToInboundMessage(interaction);
        if (handler.isOpen) {
          handler.admit(message);
        }
        const locale = await handler[endpointSpec].resolveLocale(message.authorId);
        // 即时响应（type 4）：defer(type 5) 需要 followup PATCH，未实现会让用户端一直转圈
        const commandName = String(
          (interaction.data as { name?: unknown } | undefined)?.name ?? '',
        );
        return writeJson(200, {
          type: INTERACTION_RESPONSE_CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: messages(locale)('processing', { command: commandName }),
            flags: INTERACTION_FLAG_EPHEMERAL,
          },
        });
      }
      return new Response('Unsupported interaction type', { status: 400, headers: { 'Content-Type': 'text/plain' } });
    });
  } catch (error) {
    logger.error('Discord interactions error:', error);
    return new Response('Internal Server Error', { status: 500, headers: { 'Content-Type': 'text/plain' } });
  }
}

function writeJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
