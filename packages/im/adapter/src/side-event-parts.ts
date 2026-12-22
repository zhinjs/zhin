import type { ConversationRef } from '@zhin.js/im-contract';

/** The `scene_type` + `sub_type` half of a canonical side event name (`notice.<scene>.<sub>`). */
export interface SideEventParts {
  scene_type: string;
  sub_type: string;
}

export function composeSideEventName(type: string, sceneType?: string, subType?: string): string {
  return [type, sceneType, subType].filter(Boolean).join('.');
}

export function parseSideEventName(fullName: string): { type: string; scene_type?: string; sub_type?: string } {
  const parts = fullName.split('.');
  return { type: parts[0] ?? '', scene_type: parts[1], sub_type: parts.slice(2).join('.') || undefined };
}

/** Map known platform scene domains; non-conversation events have no send target. */
export function sideEventConversation(sceneType: string | undefined, id: string): Omit<ConversationRef, 'endpoint'> | undefined {
  if (!id) return undefined;
  const kind = sceneType === 'friend' ? 'private' : sceneType;
  return kind === 'private' || kind === 'group' || kind === 'channel'
    ? Object.freeze({ kind, id })
    : undefined;
}

export function senderFromId(id: unknown, name?: string): { id: string; name: string } | undefined {
  if (id == null || id === '') return undefined;
  const s = String(id);
  return { id: s, name: name ?? s };
}
