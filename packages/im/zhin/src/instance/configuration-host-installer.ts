import { adapterFeatureId, isAdapterIndex, isSimulationOnlyAdapterIndex, type AdapterIndex } from '@zhin.js/adapter';
import { commandFeatureId, defineCommand, type CommandContext, type CommandParams } from '@zhin.js/command';
import type { ConsoleConfigApplicationStatus } from '@zhin.js/console';
import { readOperationSession, createTranslator, type Locale } from '@zhin.js/kernel';
import { describeGlobalOwnerRequired } from '@zhin.js/permission';
import type { RootResourceInstaller } from '@zhin.js/runtime';
import { ConfigChatAccessError, ConfigChatRequestRejectedError, parseConfigurationPath, formatConfigurationPath, type ConsoleConfigurationStore } from './console/module.js';
import { literalText, type ConfigurationChatAuthorizer } from '@zhin.js/core/runtime';
import { featureChatActorFailureText, isQuickReplyClick } from './feature-self-service.js';
import { unauthorizedCommandReply } from './unauthorized-command-reply.js';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

const messages = createTranslator({ "zh-CN": localeZhCN.instance["configuration-host-installer"], en: localeEn.instance["configuration-host-installer"] });

type Store = Pick<ConsoleConfigurationStore, 'readChat' | 'patchChat'>;
type Saved = ConsoleConfigApplicationStatus & { readonly revision: string };

function applicationSummary(result: Saved, locale: Locale): string {
  if (result.applicationError === 'unconfirmed') return messages(locale)('unconfirmed');
  if (result.applicationError === 'superseded') return messages(locale)('superseded');
  if (result.applicationError === 'invalid') return messages(locale)('invalidApplication');
  const app = result.application;
  if (!app || app.sourceRevision !== result.revision) return messages(locale)('noEvidence');
  const states = new Set(app.groups.map(group => group.status));
  if (states.has('unknown')) return messages(locale)('unconfirmed');
  if (states.has('superseded')) return messages(locale)('superseded');
  if (states.has('failed')) return messages(locale)('failed');
  if (states.has('restart-pending') || states.has('blocked')) return messages(locale)('pending');
  return messages(locale)(app.saved && app.generation > 0 ? 'active' : 'noEvidence');
}

function valueType(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

/**
 * Leaf-typed value parsing: JSON when it yields an allowed leaf type, otherwise the raw
 * text for string leaves. Objects are never accepted (C4 leaf-only).
 */
export function parseChatConfigurationValue(text: string, types: readonly string[]): { readonly value: unknown } | undefined {
  const allowed = (value: unknown) => {
    const type = valueType(value);
    if (type === 'object') return false;
    if (type === 'number') return types.includes('number') || types.includes('integer') && Number.isInteger(value);
    return types.includes(type);
  };
  try {
    const parsed: unknown = JSON.parse(text);
    if (allowed(parsed)) return { value: parsed };
  } catch { /* fall through to a raw string */ }
  return types.includes('string') ? { value: text } : undefined;
}

/**
 * Host-owned `config fields|get|set|unset` (alias `配置`); no Agent, model tool,
 * whole-document apply, or reply side channel. Only a private chat from a **global** chat owner
 * passes (C2, ADR 0056 §2, see `createConfigurationChatAuthorizer`); every read/write is limited
 * by the chat field policy (C3/C4).
 *
 * The declarative permit is `owner@global` + `private()` (#1250 第 78 批). `owner@global` reads
 * the sender facts the Runtime wrote on the message (`sender.chatRoleLevels.owner === 'global'`):
 * the same stored grants of the same identity (the receiving Adapter's instance alias + sender id)
 * as `senderIsGlobalOwner`, so in a group a sender who is not a global owner stays silent
 * (`permission_denied`), a private chat says how a global owner is granted, and a global owner
 * in a group is asked to use a private chat. The authorizer still runs as the authoritative,
 * execution-time check (it also requires the receiving endpoint to be started).
 */
export function installConfigurationHost(options: Readonly<{ store: Store; authorize: ConfigurationChatAuthorizer }>): RootResourceInstaller {
  return context => {
    if (!context.hasFeature?.(commandFeatureId)) return;
    const allowed = (command: CommandContext): boolean => {
      const session = readOperationSession(command.input);
      const adapters = command.project<AdapterIndex>(adapterFeatureId);
      return !!session && session.scene.kind === 'private' && isAdapterIndex(adapters) && options.authorize(session, adapters);
    };
    // #1250 owner-hints-dead-end-sandbox-only: read from capability profiles, never adapter names.
    const simulationOnly = (command: CommandContext): boolean => {
      try {
        const adapters = command.project<AdapterIndex>(adapterFeatureId);
        return isAdapterIndex(adapters) && isSimulationOnlyAdapterIndex(adapters);
      } catch { return false; }
    };
    const register = (action: '' | 'fields' | 'get' | 'set' | 'unset', params: CommandParams, execute: (command: CommandContext) => Promise<string> | string) => {
      const description = action ? `${action}Description` as const : 'description';
      context.addFeature(commandFeatureId, action ? `config/${action}` : 'config', defineCommand({
        description: messages('zh-CN')(description), descriptionI18n: { en: messages('en')(description) },
        alias: [action ? `配置 ${action}` : '配置'],
        permit: ['owner@global', 'private()'], params, options: {},
        execute: async command => {
          // The same refusal as the declarative permit `owner@global` (one variant). An authorizer
          // refusal is the message's `permission_denied` outcome and, like `restart`, stays silent
          // outside a private chat (zhinjs/zhin#1250).
          const denied = () => unauthorizedCommandReply({
            input: command.input, kind: readOperationSession(command.input)?.scene.kind,
            text: describeGlobalOwnerRequired(command.locale, { bindCommand: command.formatCommand('bind'),
              simulationOnly: simulationOnly(command) }),
            reason: 'not-global-owner', command: 'config' });
          let authorized: boolean;
          try { authorized = allowed(command); } catch { authorized = false; }
          if (!authorized) return denied();
          try {
            command.signal.throwIfAborted();
            return literalText(await execute(command));
          } catch (error) {
            if (command.signal.aborted) throw error;
            if (error instanceof ConfigChatAccessError) return messages(command.locale)(error.kind);
            if (error instanceof ConfigChatRequestRejectedError) return messages(command.locale)('rejected');
            return messages(command.locale)('unconfirmed');
          }
        },
      }));
    };
    const pathOf = (command: CommandContext): readonly string[] | undefined => {
      try { return parseConfigurationPath(typeof command.params.path === 'string' ? command.params.path : ''); }
      catch { return undefined; }
    };
    register('', {}, command => {
      const lines = ['fields', 'get', 'set', 'unset'].map(action => command.formatCommand(`config ${action}`));
      return lines.some(line => line === undefined) ? messages(command.locale)('unavailable') : lines.join('\n');
    });
    register('fields', { path: { type: 'string', optional: true } }, async command => {
      const path = pathOf(command);
      if (!path) return messages(command.locale)('path');
      const { fields = [] } = await options.store.readChat(path, 'fields');
      if (!fields.length) return messages(command.locale)('noFields');
      const lines = fields.flatMap(field => {
        const path = formatConfigurationPath(field.path);
        if (path === undefined) return [];
        const token = /^-|[\s"'\\]/u.test(path) ? JSON.stringify(path) : path;
        return [`${token}: ${field.type.join(' | ')}`];
      });
      return lines.length ? lines.join('\n') : messages(command.locale)('noFields');
    });
    register('get', { path: { type: 'string' } }, async command => {
      const path = pathOf(command);
      if (!path?.length) return messages(command.locale)('path');
      const result = await options.store.readChat(path, 'get');
      return `${messages(command.locale)('read')}\n${JSON.stringify(result.value, null, 2)}`;
    });
    const write = async (command: CommandContext, action: 'set' | 'unset') => {
      if (isQuickReplyClick(command.input)) return featureChatActorFailureText('quick-reply', command.locale);
      const path = pathOf(command);
      if (!path?.length) return messages(command.locale)('path');
      // Resolve the exact leaf first: denied paths stop here with their fixed reason,
      // its revision is this write's CAS base and its type drives value parsing.
      const same = (entry: { readonly path: readonly string[] }) => entry.path.length === path.length && entry.path.every((segment, index) => segment === path[index]);
      const leaf = await options.store.readChat(path, 'fields');
      const field = leaf.fields?.find(same);
      if (!field) return messages(command.locale)('leaf');
      // Exact fields discovery proves properties-only ancestry independently of
      // the display limit. The Store rechecks scope/schema and this revision at CAS.
      let value: unknown;
      if (action === 'set') {
        const parsed = parseChatConfigurationValue(String(command.params.value ?? ''), field.type);
        if (!parsed) return `${messages(command.locale)('value')}${field.type.join(' | ')}`;
        value = parsed.value;
      }
      command.signal.throwIfAborted();
      const result = await options.store.patchChat({ expectedRevision: leaf.revision,
        patches: action === 'set' ? [{ op: 'set', path, value }] : [{ op: 'remove', path }] });
      if (result.status === 'conflict') return messages(command.locale)('conflict');
      if (result.status === 'invalid') return messages(command.locale)('invalid');
      return `${messages(command.locale)('saved')} ${applicationSummary(result, command.locale)}`;
    };
    register('set', { path: { type: 'string' }, value: { type: 'text' } }, command => write(command, 'set'));
    register('unset', { path: { type: 'string' } }, command => write(command, 'unset'));
  };
}
