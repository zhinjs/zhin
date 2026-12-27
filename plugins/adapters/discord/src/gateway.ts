import type { EndpointEventSink } from 'zhin.js/adapter';
import { DiscordFaultProxyStrategy } from './gateway-fault-proxy.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  Client,
  Partials,
  GatewayIntentBits,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  REST,
  type RESTOptions,
  type ClientOptions,
  Routes,
  PermissionFlagsBits,
  type MessageCreateOptions,
  type Message as DiscordMessage,
} from 'discord.js';
import { formatCompact, getAdapterLogger, getLogger } from '@zhin.js/logger';
import { fetchOutboundMedia, isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import {
  createDiscordSdkLogBridge,
  DEFAULT_DISCORD_SDK_LOG_LEVEL,
  redactDiscordLogText,
  type DiscordSdkLogTarget,
} from './sdk-logger.js';
import {
  activityTypeCode,
  discordDisplayAvatar,
  resolveChannelKind,
  type DiscordButtonInbound,
  type DiscordInboundMessage,
  type DiscordOutboundBody,
  type ResolvedDiscordGatewayConfig,
} from './protocol.js';
import { discordPermissionNames, discordSenderStanding } from './sender-standing.js';

const logger = getLogger('discord');

export const DEFAULT_INTENTS = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  GatewayIntentBits.DirectMessages,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.DirectMessageReactions,
];

/** Native SDK surface; tests inject transport below the Client rather than replacing its identity. */
export type DiscordClientTransport = Client;
export function discordClientOptions(intents: readonly number[], gatewayFaultProxyUrl?: string, restOptions: Partial<RESTOptions> = {}): ClientOptions {
  return { rest: { ...restOptions, retries: 0, rejectOnRateLimit: () => true }, intents: [...intents], partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User], ...(gatewayFaultProxyUrl ? { ws: { buildStrategy: manager => new DiscordFaultProxyStrategy(manager, gatewayFaultProxyUrl) } } : {}) };
}

/** Normalized standing word (`owner` / `admin` / `member`); `undefined` outside a guild. */
export function resolveSenderRole(msg: DiscordInboundMessage): string | undefined {
  return discordSenderStanding(msg)?.standing;
}

/** A discord.js thread channel's parent channel id (threads share their parent's conversation key, ADR 0056 §2). */
function threadParentOf(channel: unknown): string | undefined {
  const thread = channel as { isThread?: () => boolean; parentId?: string | null } | null | undefined;
  return thread && typeof thread.isThread === 'function' && thread.isThread() && thread.parentId ? thread.parentId : undefined;
}

export function normalizeDiscordMessage(raw: unknown): DiscordInboundMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as DiscordMessage;
  if (!msg.author || !msg.channel) return null;

  const permissionTokens: string[] = [];
  let platformPermissions: string[] = [];
  let authorRoles: { id: string; name?: string }[] = [];
  let isGuildOwner = false;
  const member = msg.member;
  const guild = msg.guild;
  if (member && guild) {
    const checks: Array<[bigint, string]> = [
      [PermissionFlagsBits.Administrator, 'ADMINISTRATOR'],
      [PermissionFlagsBits.ManageRoles, 'MANAGE_ROLES'],
      [PermissionFlagsBits.ModerateMembers, 'MODERATE_MEMBERS'],
      [PermissionFlagsBits.ManageChannels, 'MANAGE_CHANNELS'],
      [PermissionFlagsBits.ManageGuild, 'MANAGE_GUILD'],
    ];
    for (const [bit, name] of checks) {
      if (member.permissions.has(bit)) permissionTokens.push(name);
    }
    platformPermissions = discordPermissionNames(bit => member.permissions.has(bit));
    const cache = (member.roles as { cache?: { values?: () => Iterable<{ id: string; name?: string }> } } | undefined)?.cache;
    if (cache && typeof cache.values === 'function') {
      authorRoles = [...cache.values()]
        .filter((role) => role && role.id && role.id !== guild.id)
        .map((role) => (role.name ? { id: String(role.id), name: String(role.name) } : { id: String(role.id) }));
    }
    if (guild.ownerId === msg.author.id) {
      isGuildOwner = true;
      permissionTokens.push('guild_owner', 'ADMINISTRATOR');
    }
  }

  const authorAvatar = discordDisplayAvatar(member) ?? discordDisplayAvatar(msg.author);
  return {
    id: msg.id,
    event: raw,
    platformSentAt: msg.createdTimestamp,
    content: msg.content ?? '',
    channelId: msg.channel.id,
    channelKind: resolveChannelKind(msg.channel.type),
    ...(threadParentOf(msg.channel) ? { threadParentId: threadParentOf(msg.channel)! } : {}),
    authorId: msg.author.id,
    authorName: member?.displayName || msg.author.displayName || msg.author.username,
    ...(authorAvatar ? { authorAvatar } : {}),
    authorBot: msg.author.bot,
    createdTimestamp: msg.createdTimestamp,
    guildId: guild?.id,
    isGuildOwner,
    permissionTokens,
    ...(platformPermissions.length ? { platformPermissions } : {}),
    ...(authorRoles.length ? { authorRoles } : {}),
    attachments: [...msg.attachments.values()].map((a) => ({
      id: a.id,
      name: a.name ?? undefined,
      url: a.url,
      contentType: a.contentType ?? undefined,
      size: a.size,
    })),
    embedTitles: msg.embeds.map((e) => e.title || e.description || 'embed').filter(Boolean) as string[],
    stickerNames: [...msg.stickers.values()].map((s) => s.name),
    replyToId: msg.reference?.messageId ?? undefined,
  };
}

export interface DiscordMessageCreateOptions {
  readonly signal?: AbortSignal;
  /** Downloads attachment URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

/**
 * discord.js would download an attachment URL on this host, so a URL attachment is downloaded here
 * through core `fetchOutboundMedia` (public HTTPS only, pinned DNS, every redirect checked) and sent as
 * bytes; a refused URL becomes a notice line in the message text (#1250 第 46 批).
 */
export async function toMessageCreateOptions(
  body: DiscordOutboundBody,
  { signal, fetchMedia = fetchOutboundMedia }: DiscordMessageCreateOptions = {},
): Promise<MessageCreateOptions> {
  const options: MessageCreateOptions = {
    // Everyone and roles are mentioned by their segments, not by text.
    allowedMentions: {
      parse: body.mentions?.everyone ? ['users', 'everyone'] : ['users'],
      // Discord accepts at most 100 role ids.
      ...(body.mentions?.roles?.length ? { roles: body.mentions.roles.slice(0, 100) } : {}),
      repliedUser: true,
    },
  };
  const notices: string[] = [];
  if (body.reply) options.reply = { ...body.reply };
  if (body.content) options.content = body.content;
  if (body.embeds?.length) {
    options.embeds = body.embeds.map((data) => {
      const embed = new EmbedBuilder();
      if (data.title) embed.setTitle(String(data.title));
      if (data.description) embed.setDescription(String(data.description));
      if (data.color != null) embed.setColor(data.color as number);
      if (data.url) embed.setURL(String(data.url));
      const thumb = data.thumbnail as { url?: string } | undefined;
      if (thumb?.url) embed.setThumbnail(thumb.url);
      const image = data.image as { url?: string } | undefined;
      if (image?.url) embed.setImage(image.url);
      if (data.author) embed.setAuthor(data.author as { name: string });
      if (data.footer) embed.setFooter(data.footer as { text: string });
      if (data.timestamp) embed.setTimestamp(new Date(String(data.timestamp)));
      if (Array.isArray(data.fields)) embed.addFields(data.fields as Array<{ name: string; value: string }>);
      return embed;
    });
  }
  if (body.files?.length) {
    const files: AttachmentBuilder[] = [];
    for (const file of body.files) {
      if (file.base64) {
        files.push(new AttachmentBuilder(decodeBase64(file.base64), {
          name: file.name || 'attachment',
        }));
      } else if (file.file && await fileExists(file.file)) {
        files.push(new AttachmentBuilder(file.file, {
          name: file.name || path.basename(file.file),
        }));
      } else if (file.url) {
        try {
          const { bytes } = await fetchMedia(file.url, { ...(signal ? { signal } : {}), source: 'discord' });
          files.push(new AttachmentBuilder(bytes, { name: file.name || 'attachment' }));
        } catch (error) {
          if (!isOutboundMediaRefused(error)) throw error;
          notices.push(outboundMediaNotice('file'));
        }
      } else {
        logger.warn(formatCompact({
          op: 'discord_outbound_media_dropped',
          reason: 'missing_source',
          name: file.name,
        }));
      }
    }
    if (files.length) options.files = files;
  }
  if (notices.length) options.content = [options.content, ...notices].filter(Boolean).join('\n');
  if (body.components?.length) {
    options.components = body.components.map((row) =>
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...row.components.map((btn) => {
          const b = new ButtonBuilder()
            .setLabel(btn.label)
            .setDisabled(!!btn.disabled);
          if (btn.url && btn.style === 5) {
            b.setStyle(ButtonStyle.Link).setURL(btn.url);
          } else {
            b.setCustomId(btn.custom_id ?? '');
            if (btn.style === 4) b.setStyle(ButtonStyle.Danger);
            else if (btn.style === 1) b.setStyle(ButtonStyle.Primary);
            else b.setStyle(ButtonStyle.Secondary);
          }
          return b;
        }),
      ),
    );
  }
  return options;
}

async function registerSlashCommands(
  config: ResolvedDiscordGatewayConfig,
  applicationId: string,
  agent: REST['agent'],
  guildIds: readonly string[] = [],
): Promise<void> {
  if (!config.slashCommands?.length) return;
  const rest = new REST({ version: '10', agent }).setToken(config.token);
  if (config.globalCommands) {
    await rest.put(Routes.applicationCommands(applicationId), {
      body: config.slashCommands,
    });
    logger.info(formatCompact({ op: 'slash_commands', scope: 'global' }));
    return;
  }
  // globalCommands=false 时按 guild 注册，否则 enableSlashCommands 会是静默 no-op
  if (guildIds.length === 0) {
    logger.warn(formatCompact({
      op: 'slash_commands',
      ok: false,
      error: 'enableSlashCommands=true but globalCommands=false and no guilds cached; slash commands not registered',
    }));
    return;
  }
  for (const guildId of guildIds) {
    await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
      body: config.slashCommands,
    });
  }
  logger.info(formatCompact({ op: 'slash_commands', scope: 'guild', guilds: guildIds.length }));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/** base64:// / data:*;base64, 前缀归一，Buffer.from 只接受纯 base64。 */
function decodeBase64(value: string): Buffer {
  const stripped = value.startsWith('base64://') ? value.slice('base64://'.length) : value;
  const comma = stripped.startsWith('data:') ? stripped.indexOf(',') : -1;
  return Buffer.from(comma >= 0 ? stripped.slice(comma + 1) : stripped, 'base64');
}

export interface DiscordGatewayConnectHandlers {
  readonly receive: EndpointEventSink['run'];
  readonly logger?: DiscordSdkLogTarget;
  onPlatformEvent(name: string, event: unknown): void;
  onMessage(msg: DiscordInboundMessage): void;
  onButton(interaction: DiscordButtonInbound): void;
  onGuildMemberAdd?(member: { guildId: string; userId: string; userName?: string }): void;
  onGuildMemberRemove?(member: { guildId: string; userId: string; userName?: string }): void;
  onReaction?(reaction: DiscordReactionInbound): void;
  /** A shard was closed with a code discord.js never reconnects after. */
  onDisconnect?(code: number): void;
}

/** One reaction added to / removed from a message (gateway `MESSAGE_REACTION_ADD` / `_REMOVE`). */
export interface DiscordReactionInbound {
  readonly operation: 'added' | 'removed';
  readonly messageId: string;
  readonly channelId: string;
  readonly channelKind: 'private' | 'group' | 'channel';
  readonly guildId?: string;
  readonly threadParentId?: string;
  readonly userId: string;
  readonly userName?: string;
  /** Unicode emoji, or `name:id` for a custom emoji (what `message.react` takes back). */
  readonly reaction: string;
}

/** discord.js `(MessageReaction | PartialMessageReaction, User | PartialUser)` → reaction fact; null when incomplete. */
export function normalizeDiscordReaction(
  operation: 'added' | 'removed',
  rawReaction: unknown,
  rawUser: unknown,
): DiscordReactionInbound | null {
  const reaction = rawReaction as {
    emoji?: { id?: string | null; name?: string | null };
    message?: { id?: string; channelId?: string; guildId?: string | null; channel?: unknown };
  } | null | undefined;
  const user = rawUser as { id?: string; username?: string | null; globalName?: string | null } | null | undefined;
  const message = reaction?.message;
  const emoji = reaction?.emoji;
  if (!message?.id || !message.channelId || !user?.id || !emoji) return null;
  const value = emoji.id ? (emoji.name ? `${emoji.name}:${emoji.id}` : emoji.id) : emoji.name;
  if (!value) return null;
  const channel = message.channel as { type?: number } | null | undefined;
  const channelKind = channel?.type !== undefined
    ? resolveChannelKind(channel.type)
    : message.guildId ? 'channel' : 'private';
  const threadParentId = threadParentOf(channel);
  const userName = user.globalName || user.username || undefined;
  return {
    operation,
    messageId: message.id,
    channelId: message.channelId,
    channelKind,
    ...(message.guildId ? { guildId: message.guildId } : {}),
    ...(threadParentId ? { threadParentId } : {}),
    userId: user.id,
    ...(userName ? { userName } : {}),
    reaction: value,
  };
}

export async function connectDiscordGatewayClient(
  client: DiscordClientTransport,
  config: ResolvedDiscordGatewayConfig,
  handlers: DiscordGatewayConnectHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const sdkBridge = createDiscordSdkLogBridge(
    handlers.logger ?? getAdapterLogger('discord', config.id),
    config.logLevel ?? DEFAULT_DISCORD_SDK_LOG_LEVEL,
    [config.token],
  );
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => { if (!settled) { settled = true; reject(new Error('Discord startup stopped')); } };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    const releaseAbort = () => signal?.removeEventListener('abort', onAbort);

    client.on('messageCreate', (raw) => {
      void handlers.receive(() => {
        handlers.onPlatformEvent('messageCreate', raw);
        const msg = normalizeDiscordMessage(raw);
        if (!msg) return;
        // clientReady 之后 client.user 一定可用；消息事件只会在此之后到达
        const botId = client.user?.id;
        const mentions = (raw as DiscordMessage).mentions;
        const mentionedBot = !!botId && mentions?.users?.has?.(botId) === true;
        handlers.onMessage(mentionedBot ? { ...msg, mentionedBot: true } : msg);
      }).catch(() => logger.debug('Native callback was not admitted'));
    });

    client.on('interactionCreate', (raw) => {
      void handlers.receive(() => {
        handlers.onPlatformEvent('interactionCreate', raw);
        const interaction = raw as {
          isButton?(): boolean;
          deferUpdate?(): Promise<unknown>;
          id: string;
          customId: string;
          channel?: { id: string; type: number } | null;
          channelId?: string;
          guildId?: string | null;
          user: { id: string; username?: string; displayName?: string };
          message?: { id: string };
        };
        const isButton = interaction.isButton?.() === true;
        logger.info(formatCompact({ op: 'discord_gateway_interaction_received', button: isButton, cachedChannel: !!interaction.channel, hasChannelId: !!interaction.channelId }));
        if (!isButton) return;
        const ack = interaction.deferUpdate?.().then(() => {
          logger.info(formatCompact({ op: 'discord_gateway_button_ack', status: 'confirmed' }));
        }).catch(() => {
          // SDK errors may contain token-bearing callback URLs; log no raw error.
          logger.warn(formatCompact({ op: 'discord_gateway_button_ack', status: 'failed' }));
        });
        const channelId = interaction.channelId ?? interaction.channel?.id;
        if (!channelId) {
          logger.warn(formatCompact({ op: 'discord_gateway_button_dropped', reason: 'missing_channel_id' }));
          return ack ? awaitOwnedAck(ack, signal) : undefined;
        }
        handlers.onButton({
          event: raw,
          platformSentAt: raw.createdTimestamp,
          id: interaction.id,
          customId: interaction.customId,
          channelId,
          channelKind: interaction.channel ? resolveChannelKind(interaction.channel.type) : interaction.guildId ? 'channel' : 'private',
          ...(threadParentOf(interaction.channel) ? { threadParentId: threadParentOf(interaction.channel)! } : {}),
          ...(interaction.guildId ? { guildId: interaction.guildId } : {}),
          userId: interaction.user.id,
          userName: interaction.user.username || interaction.user.displayName || interaction.user.id,
          sourceMessageId: interaction.message?.id,
        });
        return ack ? awaitOwnedAck(ack, signal) : undefined;
      }).catch(() => logger.debug('Native callback was not admitted'));
    });

    const onReaction = (event: string, operation: 'added' | 'removed', reaction: unknown, user: unknown) => {
      void handlers.receive(() => {
        handlers.onPlatformEvent(event, reaction);
        const normalized = normalizeDiscordReaction(operation, reaction, user);
        if (normalized) handlers.onReaction?.(normalized);
      }).catch(() => logger.debug('Native callback was not admitted'));
    };
    client.on('messageReactionAdd', (reaction, user) => onReaction('messageReactionAdd', 'added', reaction, user));
    client.on('messageReactionRemove', (reaction, user) => onReaction('messageReactionRemove', 'removed', reaction, user));

    client.on('guildMemberAdd', (raw) => {
      void handlers.receive(() => {
        handlers.onPlatformEvent('guildMemberAdd', raw);
        const member = raw as {
          guild?: { id?: string };
          user?: { id?: string; username?: string; displayName?: string };
        };
        const guildId = member.guild?.id;
        const userId = member.user?.id;
        if (!guildId || !userId) return;
        handlers.onGuildMemberAdd?.({
          guildId,
          userId,
          userName: member.user?.username || member.user?.displayName,
        });
      }).catch(() => logger.debug('Native callback was not admitted'));
    });

    client.on('guildMemberRemove', (raw) => {
      void handlers.receive(() => {
        handlers.onPlatformEvent('guildMemberRemove', raw);
        const member = raw as {
          guild?: { id?: string };
          user?: { id?: string; username?: string; displayName?: string };
        };
        const guildId = member.guild?.id;
        const userId = member.user?.id;
        if (!guildId || !userId) return;
        handlers.onGuildMemberRemove?.({
          guildId,
          userId,
          userName: member.user?.username || member.user?.displayName,
        });
      }).catch(() => logger.debug('Native callback was not admitted'));
    });

    client.on('shardDisconnect', event => handlers.onDisconnect?.(event.code));

    client.once('clientReady', () => {
      if (signal?.aborted) return;
      handlers.onPlatformEvent('clientReady', client.user);
      void (async () => {
        try {
          if (config.defaultActivity && client.user?.setActivity) {
            client.user.setActivity(config.defaultActivity.name, {
              type: activityTypeCode(config.defaultActivity.type),
              url: config.defaultActivity.url,
            });
          }
          if (config.enableSlashCommands && config.slashCommands?.length && client.user) {
            const guildIds = [...client.guilds.cache.values()].map((guild) => guild.id);
            await registerSlashCommands(config, client.user.id, client.rest.agent, guildIds);
          }
          if (!settled) {
            settled = true;
            releaseAbort();
            resolve();
          }
        } catch (error) {
          if (!settled) {
            settled = true;
            releaseAbort();
            reject(error);
          }
        }
      })();
    });

    client.on('error', (error) => {
      sdkBridge.error(error);
      if (!settled) {
        settled = true;
        releaseAbort();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

    if (sdkBridge.warnEnabled) {
      client.on('warn', (info) => {
        sdkBridge.warn(info);
      });
    }

    if (sdkBridge.debugEnabled) {
      client.on('debug', (info) => {
        sdkBridge.debug(info);
      });
    }

    client.login(config.token).then(() => {
      if (signal?.aborted) void Promise.resolve(client.destroy()).catch(() => {});
    }).catch((error) => {
      if (!settled) {
        settled = true;
        releaseAbort();
        const raw = redactDiscordLogText(error instanceof Error ? error.message : String(error), [config.token]);
        const tokenShapeHint = config.token.split('.').length === 3
          ? ''
          : '；当前 token 不是标准三段式 Bot Token 格式，请到 Discord Developer Portal → Bot → Reset Token 重新获取（勿用 Client Secret）';
        reject(
          new Error(
            `Discord 连接失败：请检查 token 是否为 Bot Token 且未过期、Bot 是否已开启所需 Intents${tokenShapeHint}（原始错误：${raw}）`,
            { cause: error instanceof Error ? error : undefined },
          ),
        );
      }
    });
  });
}

/** Logical cancellation only; the native SDK still owns its already-started ACK. */
function awaitOwnedAck<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}
