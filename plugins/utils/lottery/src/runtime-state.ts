import type { Locale } from 'zhin.js/i18n';
import { definePluginStore } from 'zhin.js';
import type { LotteryConfig } from './config.js';
import type { LotteryDb } from './db.js';
import type { GameId } from './types.js';

export interface LotteryRuntime {
  readonly locale?: Locale;
  readonly db: LotteryDb;
  readonly config: Readonly<LotteryConfig>;
  readonly enabledGames: readonly GameId[];
  /** Pushes to every configured target; resolves to how many were sent or are waiting for their account. */
  readonly outbound: ((text: string) => Promise<number>) | null;
}

export const lotteryRuntimeStore = definePluginStore<LotteryRuntime>(
  'zhin.lottery.runtime',
  'Owner-scoped Lottery runtime',
);
export const lotteryRuntimeToken = lotteryRuntimeStore;
