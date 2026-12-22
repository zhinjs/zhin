import type { DeliveryTarget, TargetMigrationScopes } from 'zhin.js/plugin-runtime';
import type { Locale } from 'zhin.js/i18n';
import { definePluginStore, type DeliveryRetryQueue } from 'zhin.js';
import type { RssConfig } from './feed.js';
import type { RssMemoryDb } from './memory-store.js';
import type { ChannelInfo } from './channel.js';

export type RssOutboundPush = (input: {
  /** Explicit canonical target on new records; absent only at the pending historical-data boundary. */
  readonly target?: DeliveryTarget;
  readonly adapterName: string;
  readonly endpointKey: string;
  readonly channelType: ChannelInfo['channelType'];
  readonly channelId: string;
  readonly content: string;
  readonly locale?: Locale;
}) => Promise<void>;

/** Outcome of the latest fetch of one feed URL, kept in memory since the instance started. */
export interface RssFeedHealth {
  readonly checkedAt: number;
  /** Set when the latest fetch failed. */
  readonly error?: string;
  /** Newest item of the latest successful fetch. */
  readonly latest?: { readonly title: string; readonly link: string };
}

/** Outcome of the latest delivery to one subscription (by row id). */
export interface RssDeliveryHealth {
  readonly at: number;
  readonly error?: string;
}

export interface RssHealthBook {
  readonly feeds: Map<string, RssFeedHealth>;
  readonly deliveries: Map<string, RssDeliveryHealth>;
}

export function createRssHealthBook(): RssHealthBook {
  return { feeds: new Map(), deliveries: new Map() };
}

export interface RssRuntime {
  readonly migrationScopes?: TargetMigrationScopes;
  readonly locale?: Locale;
  readonly db: RssMemoryDb;
  readonly config: Readonly<RssConfig>;
  readonly outbound: RssOutboundPush | null;
  /** Holds pushes whose account is offline; absent in bare test runtimes (then they fail like any other). */
  readonly retry?: DeliveryRetryQueue;
  /** Fetch and delivery outcomes for the Console page; absent in bare test runtimes. */
  readonly health?: RssHealthBook;
}

export const rssRuntimeStore = definePluginStore<RssRuntime>(
  'zhin.rss.runtime',
  'Owner-scoped RSS runtime',
);
export const rssRuntimeToken = rssRuntimeStore;
