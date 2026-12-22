import type { ConversationRef } from '@zhin.js/im-contract';

interface OneBotLikeEventBase {
  readonly id: string;
  readonly name: string;
  readonly endpointId: string;
  readonly clientAdapter: string;
  readonly timestamp: number;
  /** The untouched platform payload. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

interface OneBotLikeSender {
  readonly id: string;
  readonly name?: string;
}

/** Payload of `notice.receive`; assignable to `IncomingNotice` of `@zhin.js/core`. */
export interface OneBotLikeNotice extends OneBotLikeEventBase {
  readonly type: 'notice';
  readonly conversation?: Omit<ConversationRef, 'endpoint'>;
  readonly actor?: OneBotLikeSender;
  readonly target?: OneBotLikeSender;
  readonly messageId?: string;
  readonly reaction?: string;
  readonly operation?: 'added' | 'removed';
  readonly durationSeconds?: number;
  readonly role?: string;
  readonly enabled?: boolean;
  readonly value?: string;
}

/** Payload of `request.receive`; assignable to `IncomingRequest` of `@zhin.js/core`. */
export interface OneBotLikeRequest extends OneBotLikeEventBase {
  readonly type: 'request';
  readonly conversation?: Omit<ConversationRef, 'endpoint'>;
  readonly actor: OneBotLikeSender;
  readonly comment?: string;
  readonly $approve: (remark?: string) => Promise<void>;
  readonly $reject: (reason?: string) => Promise<void>;
}

/** Payload of `system.receive`; assignable to `IncomingSystemEvent` of `@zhin.js/core`. */
export interface OneBotLikeSystemEvent extends OneBotLikeEventBase {
  readonly type: 'system';
}

/** Keep native fields under metadata; never mutate or flatten the platform event. */
export function withRawMetadata<T extends OneBotLikeEventBase>(raw: object, event: Omit<T, 'metadata'>): T {
  return Object.freeze({ ...event, metadata: Object.freeze({ ...raw }) }) as T;
}
