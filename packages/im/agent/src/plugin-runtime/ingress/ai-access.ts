/**
 * `ai.access`: who may use the AI over IM. One decision for every IM entry that can start a model
 * call: addressed messages, live-room messages, ambient interjection (its judge included) and scene
 * event wakes. Commands, middlewares and other plugin features are not AI entries and never read it.
 *
 * `whitelist` admits a message when its sender is in `users` OR its group / channel is in `groups`.
 * `closed` admits nobody, owners included. An unknown mode counts as `closed`.
 *
 * Internal module: deliberately not re-exported from the ingress index.
 */
import type { AIAccessConfig } from '@zhin.js/core';
import type { ConversationRef } from '@zhin.js/im';

/** Closed outcome reasons (`filtered_by_policy`). */
export type AiAccessDenial = 'ai_access_closed' | 'ai_access_not_listed';

export interface AiAccessSubject {
  readonly conversation: Pick<ConversationRef, 'kind' | 'id'>;
  /** Authenticated sender id; absent for an event nobody sent (a scene event wake). */
  readonly senderId?: string;
}

const isUnset = (value: unknown): boolean => value === undefined || value === null;

function modeOf(config: AIAccessConfig | null | undefined): 'open' | 'closed' | 'whitelist' | 'unknown' {
  const mode: unknown = config?.mode;
  if (isUnset(mode)) return 'open';
  return mode === 'open' || mode === 'closed' || mode === 'whitelist' ? mode : 'unknown';
}

/** YAML ids may arrive as numbers; anything that is not a list admits nobody. */
function lists(ids: unknown, id: string | undefined): boolean {
  if (!id || !Array.isArray(ids)) return false;
  return ids.some(entry => (typeof entry === 'string' || typeof entry === 'number') && String(entry).trim() === id);
}

/** Why the AI is not available here, or `undefined` when it is. */
export function aiAccessDenial(config: AIAccessConfig | null | undefined, subject: AiAccessSubject): AiAccessDenial | undefined {
  const mode = modeOf(config);
  if (mode === 'open') return undefined;
  if (mode !== 'whitelist') return 'ai_access_closed';
  if (lists(config?.users, subject.senderId)) return undefined;
  if (subject.conversation.kind !== 'private' && lists(config?.groups, subject.conversation.id)) return undefined;
  return 'ai_access_not_listed';
}

/** A configuration that does not do what it looks like; logged once when the AI service starts. */
export function aiAccessConfigWarning(config: AIAccessConfig | null | undefined): string | undefined {
  const mode = modeOf(config);
  if (mode === 'unknown') return `ai.access.mode 只能是 open、closed 或 whitelist，当前值无效，已按 closed 处理（AI 对所有人关闭）`;
  if (mode === 'open' && isUnset(config?.mode) && (config?.users?.length || config?.groups?.length)) {
    return 'ai.access 填了 users / groups 但没有写 mode，名单不生效；需要按名单放行请设置 mode: whitelist';
  }
  return undefined;
}
