import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProviderCallContext } from '@zhin.js/ai/provider';
import type { DeliveryTarget } from '@zhin.js/kernel';
import type { UsageSubject } from '@zhin.js/core';
import { capabilityLocalName } from '../plugin-runtime/ingress/request-capabilities.js';
import type { SpendSettings } from './config.js';

/** The chat a model request is made for. */
export interface SpendTarget {
  /** Names the platform goes by: the adapter instance and its client adapter, usually the same. */
  readonly platforms: readonly string[];
  /** The bot account the chat is reached through. */
  readonly account?: string;
  /** `private` / `group` / `channel`; both shared kinds when the source cannot tell them apart. */
  readonly kinds: readonly string[];
  readonly id?: string;
  /** The enclosing chat (a channel's server), when there is one. */
  readonly parent?: Readonly<{ kind?: string; id: string }>;
}

const current = new AsyncLocalStorage<SpendTarget | null>();

/**
 * Names the chat for model requests whose own context does not carry one (interjection judging,
 * scheduled jobs, plugin completions). A request's own chat always wins. `null` states that there is
 * none, so work started from a chat's context is not charged to it; `undefined` changes nothing.
 */
export function runWithSpendTarget<T>(target: SpendTarget | null | undefined, run: () => T): T {
  return target === undefined ? run() : current.run(target, run);
}

function names(...values: readonly (string | null | undefined)[]): readonly string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

export function conversationSpendTarget(conversation: DeliveryTarget, account?: string, platform?: string): SpendTarget {
  return Object.freeze({
    platforms: names(platform, capabilityLocalName(conversation.endpoint.id), conversation.endpoint.adapter),
    ...(account ? { account } : {}),
    kinds: [conversation.kind],
    id: conversation.id,
    ...(conversation.parent ? { parent: { kind: conversation.parent.kind, id: conversation.parent.id } } : {}),
  });
}

/** The one chat `subjects` share; `null` when they come from several or name none, `undefined` without subjects. */
export function subjectSpendTarget(subjects: readonly UsageSubject[]): SpendTarget | null | undefined {
  if (!subjects.length) return undefined;
  const targets = new Map(subjects.map(subject => {
    const target = subjectTarget(subject);
    return [target && JSON.stringify([target.platforms, target.account, target.id]), target];
  }));
  return targets.size === 1 ? [...targets.values()][0]! : null;
}

function subjectTarget({ chat, groupId }: UsageSubject): SpendTarget | null {
  if (chat) {
    return Object.freeze({ platforms: [chat.platform], account: chat.account, kinds: [chat.kind], id: chat.id, ...(chat.parent ? { parent: chat.parent } : {}) });
  }
  // Subjects a plugin wrote by hand only have the quota key `<platform>:<account>:<chat id>`.
  const [, platform, account, id] = /^([^:]+):([^:]+):(.+)$/u.exec(groupId ?? '') ?? [];
  return platform && account && id ? Object.freeze({ platforms: [platform], account, kinds: ['group', 'channel'], id }) : null;
}

/** The chat encoded by `inferencePolicyKeys`, else the surrounding {@link runWithSpendTarget}. */
export function resolveSpendTarget(context: ProviderCallContext): SpendTarget | undefined {
  if (context.sceneKey) {
    try {
      const [, platform, account, adapter, , kind, id, parentKind, parentId] = JSON.parse(context.sceneKey) as (string | null)[];
      if (platform && id) {
        return { platforms: names(platform, adapter), ...(account ? { account } : {}),
          kinds: names(kind), id, ...(parentId ? { parent: { ...(parentKind ? { kind: parentKind } : {}), id: parentId } } : {}) };
      }
    } catch { /* Not a chat address: fall back to the surrounding target. */ }
  }
  return current.getStore() ?? undefined;
}

/** Customer of a chat: the chat itself, then the chat around it, then the bot account. */
export function spendCustomerOf(settings: SpendSettings, target: SpendTarget | undefined): string | undefined {
  if (!target) return undefined;
  const { platforms, account, kinds, id, parent } = target;
  const find = (addresses: ReadonlyMap<string, string>, suffix: string | undefined): string | undefined => suffix === undefined ? undefined
    : platforms.map(platform => addresses.get(`${platform}:${suffix}`)).find(customer => customer !== undefined);
  return kinds.map(kind => find(settings.conversations, id && `${kind}:${id}`)).find(customer => customer !== undefined)
    ?? find(settings.conversations, id)
    ?? find(settings.conversations, parent?.kind && `${parent.kind}:${parent.id}`) ?? find(settings.conversations, parent?.id)
    ?? find(settings.accounts, account);
}

/** Address an operator can paste into `customers[].conversations`; '' when the request has no chat. */
export function spendSource(target: SpendTarget | undefined): string {
  if (!target?.id) return '';
  return `${target.platforms[0]}:${target.kinds.length === 1 ? `${target.kinds[0]}:` : ''}${target.id}`.slice(0, 200);
}
