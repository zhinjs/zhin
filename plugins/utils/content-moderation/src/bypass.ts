import { checkBuiltinPermit, type PermissionSubject } from '@zhin.js/permission';
import type { ModerationConfig } from './types.js';

export interface BypassInput {
  readonly sender?: string;
  readonly conversationId: string;
  /**
   * The message projected for the shared permit evaluator (`toPermissionSubject(message)`): zhin
   * chat role (`sender.chatRole`) and platform standing (`sender.platform`), ADR 0056 §5.
   */
  readonly subject?: PermissionSubject;
}

export interface WhitelistOverlay {
  readonly addedUserIds?: ReadonlySet<string>;
  readonly addedConversationIds?: ReadonlySet<string>;
  readonly removedUserIds?: ReadonlySet<string>;
  readonly removedConversationIds?: ReadonlySet<string>;
}

export function shouldBypassInbound(
  config: ModerationConfig,
  input: BypassInput,
  overlay?: WhitelistOverlay,
): boolean {
  if (!config.enabled || !config.inbound.enabled) return true;

  const sender = input.sender?.trim();
  if (sender) {
    const inConfig = config.inbound.whitelist.userIds.includes(sender)
      && !overlay?.removedUserIds?.has(sender);
    const inRuntime = Boolean(overlay?.addedUserIds?.has(sender));
    if (inConfig || inRuntime) return true;
    const subject = input.subject;
    if (subject && config.inbound.bypass.some(permit => checkBuiltinPermit(permit, subject))) return true;
  }

  const inConvConfig = config.inbound.whitelist.conversationIds.includes(input.conversationId)
    && !overlay?.removedConversationIds?.has(input.conversationId);
  const inConvRuntime = Boolean(overlay?.addedConversationIds?.has(input.conversationId));
  if (inConvConfig || inConvRuntime) {
    return true;
  }

  return false;
}

export function shouldBypassOutbound(config: ModerationConfig): boolean {
  if (!config.enabled || !config.outbound.enabled) return true;
  return config.outbound.bypass === true;
}
