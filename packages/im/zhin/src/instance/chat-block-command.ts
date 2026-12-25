/**
 * `拉黑` / `block` and `取消拉黑` / `unblock`: an admin (or owner) makes the bot ignore someone from the
 * chat. Always installed: unlike `功能` / `角色` it grants nobody anything, and it needs a stored role.
 *
 * - The actor needs `admin` at the scope. Without one named, the widest scope they administer is used.
 * - An owner is never blocked, an admin only by an owner, and nobody blocks themselves.
 * - `unblock` lifts every block covering the person here that the actor's role reaches.
 * - A sender without the role is refused silently in a group (`unauthorizedCommandReply`).
 * - The routes are `chat-block` / `chat-unblock`; the names people type are aliases that give way to
 *   a project's own commands (`$builtin`).
 */
import { commandFeatureId, defineCommand, type CommandContext } from '@zhin.js/command';
import { chatRoleIncludes, chatScopeChain, isChatIdentity, type ChatIdentity } from '@zhin.js/core';
import { literalText } from '@zhin.js/core/runtime';
import type { ConsoleAuditEntry } from '@zhin.js/http';
import { createTranslator, type FeatureConfigLevel, type Locale, type SnapshotReader } from '@zhin.js/kernel';
import type { RootResourceInstaller } from '@zhin.js/runtime';
import { ChatBlockStorageUnavailableError, roleTouchedByBlock, type ChatBlockEntry, type ChatBlockStore } from './chat-blocks.js';
import type { InstanceChatRoleService } from './chat-roles.js';
import {
  FeatureChatRefusal, featureChatTokens, levelName, levelPicker, refuse, requireActor, resolveFeatureChatActor, resolvePersonRef,
  type FeatureChatActor, type FeatureChatInput, type FeatureChatToken,
} from './feature-self-service.js';
import { unauthorizedCommandReply } from './unauthorized-command-reply.js';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

const messages = createTranslator({ 'zh-CN': localeZhCN.instance['chat-block-command'], en: localeEn.instance['chat-block-command'] });

const LEVELS: readonly FeatureConfigLevel[] = ['global', 'adapter', 'endpoint', 'conversation'];
const LIST_WORDS: ReadonlySet<string> = new Set(['列表', 'list']);
/** Mentions of a whole room, never a person. */
const EVERYONE: ReadonlySet<string> = new Set(['all', 'here', 'everyone', 'channel']);
const LIST_LIMIT = 30;

export interface ChatBlockCommandDeps {
  readonly blocks: ChatBlockStore;
  readonly roles: InstanceChatRoleService;
  readonly audit?: (entry: ConsoleAuditEntry) => void;
  readonly publishEvent?: (type: string, data: unknown) => void;
}

export interface ChatBlockCommandInput extends Pick<FeatureChatInput, 'tokens' | 'actor' | 'locale'> {
  /** The other command as this conversation sends it (named in the reply). */
  readonly inverse: string;
  readonly command: string;
}

const scopeAt = (actor: FeatureChatActor, level: FeatureConfigLevel) => chatScopeChain(actor.conversationKey)[LEVELS.indexOf(level)]!;
const show = (identity: ChatIdentity) => identity.userId;

/** The scopes of the actor's conversation they administer, widest first. */
function managedLevels(deps: ChatBlockCommandDeps, actor: FeatureChatActor): readonly FeatureConfigLevel[] {
  return LEVELS.filter(level => deps.roles.hasRole(actor.identity, scopeAt(actor, level), 'admin'));
}

function readTarget(token: FeatureChatToken | undefined, actor: FeatureChatActor, deps: ChatBlockCommandDeps, locale: Locale): ChatIdentity {
  const t = messages(locale);
  if (typeof token === 'string' && token.startsWith('#')) {
    const person = resolvePersonRef(deps.roles.store, token.slice(1));
    if ('error' in person) {
      return refuse('person-not-found', t(person.error === 'principalAmbiguous' ? 'personAmbiguous' : 'personNotFound', { prefix: person.prefix }));
    }
    return person.identities.find(identity => identity.adapter === actor.identity.adapter) ?? refuse('person-no-identity', t('personNoIdentity'));
  }
  const at = (userId: string | undefined): ChatIdentity => ({ adapter: actor.identity.adapter, userId: userId ?? '' });
  // Quoted text is typed text too.
  const typed = typeof token === 'object' && 'user' in token ? undefined : at(typeof token === 'object' ? token.text : token);
  // Someone who has spoken is known by exactly this id, whatever it looks like.
  const identity = !typed ? at(EVERYONE.has((token as { user: string }).user.toLowerCase()) ? undefined : (token as { user: string }).user)
    : isChatIdentity(typed) && deps.roles.store.principals.identity(typed) ? typed : at(mentionedId(typed.userId));
  return isChatIdentity(identity) ? identity : refuse('usage', t('userMissing'));
}

/** Mention markup some platforms leave in the text: `<@id>`, `<@!id>`, `<@id|name>`, `(met)id(met)`. */
const MENTION_MARKUP = /^(?:<@!?([^<>|&\s]+)(?:\|[^<>]*)?>|\(met\)([^()\s]+)\(met\))$/u;

/**
 * The user id a typed target names; undefined when it is no id. Where a platform sends a mention as plain
 * text (`@name`), the id is unknown: blocking the text would silence nobody and still say "blocked".
 */
function mentionedId(token: string): string | undefined {
  const markup = MENTION_MARKUP.exec(token);
  const id = markup ? markup[1] ?? markup[2]! : token;
  const word = id.toLowerCase();
  // `@name:server` is a complete user id (Matrix style), a bare `@name` is not.
  if (/^(?:[＠<(]|@(?!.+:.))/u.test(id) || !id || EVERYONE.has(word) || LIST_WORDS.has(word) || levelPicker(id) !== null) return undefined;
  return id;
}

function samePerson(deps: ChatBlockCommandDeps, left: ChatIdentity, right: ChatIdentity): boolean {
  return deps.roles.principalOf(left).id === deps.roles.principalOf(right).id;
}

function auditor(deps: ChatBlockCommandDeps, actor: FeatureChatActor) {
  return (action: 'add' | 'remove', target: ChatIdentity, scope: string, outcome: ConsoleAuditEntry['outcome'], reason?: string) => {
    try {
      deps.audit?.({ actor: `chat:${actor.identity.adapter}:${actor.identity.userId}`.slice(0, 256), action: `chat-blocks.chat:${action}`,
        target: `${target.adapter}:${target.userId}`.slice(0, 512), outcome, detail: Object.freeze({ scope: scope || '*', ...(reason ? { reason } : {}) }) });
    } catch { /* audit never breaks a command */ }
  };
}

async function saved(work: () => Promise<'saved' | 'unchanged'>, onError: () => void, locale: Locale): Promise<'saved' | 'unchanged'> {
  try { return await work(); } catch (error) {
    onError();
    return error instanceof ChatBlockStorageUnavailableError
      ? refuse('blocks-unpersisted', messages(locale)('unpersisted')) : refuse('failed', messages(locale)('failed'));
  }
}

/** Runs `拉黑 …`; throws a {@link FeatureChatRefusal} for a refusal. */
export async function runBlockChat(input: ChatBlockCommandInput, deps: ChatBlockCommandDeps): Promise<string> {
  const { locale, tokens } = input;
  const t = messages(locale);
  const actor = requireActor(input.actor, locale);
  const managed = managedLevels(deps, actor);
  if (managed.length === 0) return refuse('not-admin', t('denied'));
  const first = tokens[0];
  if (first === undefined || (typeof first === 'string' && LIST_WORDS.has(first.toLowerCase()) && tokens.length === 1)) {
    const visible = new Set(managed.map(level => scopeAt(actor, level)));
    const entries = deps.blocks.list().filter(entry => visible.has(entry.key));
    if (entries.length === 0) return t('listEmpty');
    return [t('listHeader'),
      ...entries.slice(0, LIST_LIMIT).map(entry => t('listLine', { user: `${entry.adapter}:${entry.userId}`, level: levelName(locale, entry.level) })),
      ...(entries.length > LIST_LIMIT ? [t('listMore', { count: entries.length - LIST_LIMIT })] : [])].join('\n');
  }
  if (tokens.length > 2 || (tokens.length === 2 && typeof tokens[1] !== 'string')) return refuse('usage', t('usage', { command: input.command }));
  const target = readTarget(first, actor, deps, locale);
  const named = tokens[1] === undefined ? undefined : levelPicker(tokens[1] as string);
  if (named === null) return refuse('usage', t('usage', { command: input.command }));
  const level = named ?? managed[0]!;
  // An admin here naming a wider scope is answered in a group too (another reason than `not-admin`).
  if (!managed.includes(level)) return refuse('scope-denied', t('denied'));
  if (level === 'conversation' && actor.kind === 'private') return refuse('private-conversation', t('privateConversation'));
  const scope = scopeAt(actor, level);
  const audit = auditor(deps, actor);
  if (samePerson(deps, actor.identity, target)) return refuse('self', t('self'));
  const role = roleTouchedByBlock(deps.roles, target, scope);
  if (role === 'owner' || (role === 'admin' && !chatRoleIncludes(deps.roles.roleAt(actor.identity, scope), 'owner'))) {
    audit('add', target, scope, 'denied', `target-${role}`);
    return refuse(`target-${role}`, t(role === 'owner' ? 'targetOwner' : 'targetAdmin', { user: show(target) }));
  }
  const status = await saved(() => deps.blocks.block({ level, key: scope, ...target, blockedBy: `chat:${actor.identity.adapter}:${actor.identity.userId}` }),
    () => audit('add', target, scope, 'error'), locale);
  audit('add', target, scope, 'ok');
  if (status === 'saved') deps.publishEvent?.('chat-blocks:updated', { level, key: scope });
  const reply = t(status === 'saved' ? 'blocked' : 'already', { user: show(target), level: levelName(locale, level), command: input.inverse });
  // A typed id is not checked against the platform: say so when nobody with it has spoken yet.
  const text = typeof first === 'string' ? first : 'text' in first ? first.text : undefined;
  const typed = text !== undefined && !(text === first && text.startsWith('#')) && !MENTION_MARKUP.test(text);
  return typed && !deps.roles.store.principals.identity(target) ? `${reply}\n${t('unknownUser', { user: show(target) })}` : reply;
}

/** Runs `取消拉黑 …`; throws a {@link FeatureChatRefusal} for a refusal. */
export async function runUnblockChat(input: ChatBlockCommandInput, deps: ChatBlockCommandDeps): Promise<string> {
  const { locale, tokens } = input;
  const t = messages(locale);
  const actor = requireActor(input.actor, locale);
  const managed = managedLevels(deps, actor);
  if (managed.length === 0) return refuse('not-admin', t('denied'));
  if (tokens.length !== 1) return refuse('usage', t('unblockUsage', { command: input.command }));
  const target = readTarget(tokens[0], actor, deps, locale);
  const levels = (entries: readonly ChatBlockEntry[]) => [...new Set(entries.map(entry => levelName(locale, entry.level)))].join(locale === 'en' ? ', ' : '、');
  const entries = deps.blocks.entriesFor(target, actor.conversationKey);
  if (entries.length === 0) return t('notBlocked', { user: show(target) });
  const mine = entries.filter(entry => managed.includes(entry.level));
  const audit = auditor(deps, actor);
  for (const entry of mine) {
    await saved(() => deps.blocks.unblock(entry), () => audit('remove', entry, entry.key, 'error'), locale);
    audit('remove', entry, entry.key, 'ok');
    deps.publishEvent?.('chat-blocks:updated', { level: entry.level, key: entry.key });
  }
  const above = entries.filter(entry => !mine.includes(entry));
  return [...(mine.length ? [t('unblocked', { user: show(target), levels: levels(mine) })] : []),
    ...(above.length ? [t('stillBlocked', { user: show(target), levels: levels(above) })] : [])].join('\n');
}

/** Root commands `chat-block` (block / 拉黑) and `chat-unblock` (unblock / 取消拉黑). */
export function installChatBlockCommands(options: ChatBlockCommandDeps & Readonly<{ snapshots: SnapshotReader }>): RootResourceInstaller {
  return context => {
    if (!context.hasFeature?.(commandFeatureId)) return;
    const run = async (command: CommandContext, execute: typeof runBlockChat, name: 'chat-block' | 'chat-unblock') => {
      const lease = options.snapshots.acquire();
      let resolved;
      try { resolved = resolveFeatureChatActor(lease.value, command.input); } finally { lease.release(); }
      const actor = resolved.ok ? resolved.actor : resolved.reason;
      const other = name === 'chat-block' ? 'chat-unblock' : 'chat-block';
      try {
        return literalText(await execute({ tokens: featureChatTokens(command), actor, locale: command.locale,
          command: command.formatCommand(name) ?? name, inverse: command.formatCommand(other) ?? other }, options));
      } catch (error) {
        if (!(error instanceof FeatureChatRefusal) || error.reason !== 'not-admin') throw error;
        return unauthorizedCommandReply({ input: command.input, kind: typeof actor === 'object' ? actor.kind : undefined,
          text: error.message, reason: error.reason, command: name });
      }
    };
    context.addFeature(commandFeatureId, 'chat-block', defineCommand({
      $builtin: true,
      description: messages('zh-CN')('description'), descriptionI18n: { en: messages('en')('description') },
      alias: ['block', '拉黑'], preferredAliasI18n: { 'zh-CN': '拉黑', en: 'block' }, menu: 'private', options: {},
      execute: (command: CommandContext) => run(command, runBlockChat, 'chat-block'),
    }));
    context.addFeature(commandFeatureId, 'chat-unblock', defineCommand({
      $builtin: true,
      description: messages('zh-CN')('unblockDescription'), descriptionI18n: { en: messages('en')('unblockDescription') },
      alias: ['unblock', '取消拉黑', '解除拉黑'], preferredAliasI18n: { 'zh-CN': '取消拉黑', en: 'unblock' }, menu: 'private', options: {},
      execute: (command: CommandContext) => run(command, runUnblockChat, 'chat-unblock'),
    }));
  };
}
