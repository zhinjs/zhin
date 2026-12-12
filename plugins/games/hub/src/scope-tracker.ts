import {
  createDeliveryTarget,
  definePluginStore,
  type DeliveryTarget,
  type PluginStateStore,
} from 'zhin.js';
import { channelKey } from '@zhin.js/game-kit';

const SCOPE_STATE_KEY = 'known-scopes';
const MAX_KNOWN_CHANNELS = 50;
const MAX_KNOWN_PLAYERS = 100;

export interface KnownGamePlayer {
  readonly userId: string;
  readonly userName: string;
}

interface PersistedScopes {
  readonly channels?: readonly string[];
  readonly players?: readonly KnownGamePlayer[];
}

export interface GameHubScopeTracker {
  recordChannel(key: string): void;
  recordPlayer(userId: string, userName?: string): void;
  recordTarget(target: DeliveryTarget, sender?: { readonly id?: string; readonly name?: string }): void;
  listChannels(): Promise<readonly string[]>;
  listPlayers(): Promise<readonly KnownGamePlayer[]>;
}

export const gameHubScopeStore = definePluginStore<GameHubScopeTracker>(
  'zhin.game-hub.scopes',
  'Observed conversation channel keys and players for Game Hub default aggregation',
);

export function createGameHubScopeTracker(state?: PluginStateStore): GameHubScopeTracker {
  const channels = new Map<string, true>();
  const players = new Map<string, string>();
  let loaded = !state;
  let loadPromise: Promise<void> | undefined;
  let flushChain: Promise<void> = Promise.resolve();
  let dirty = false;

  const rememberChannel = (raw: string): boolean => {
    const key = raw.trim();
    if (!key) return false;
    const existed = channels.has(key);
    if (existed) {
      channels.delete(key);
    } else if (channels.size >= MAX_KNOWN_CHANNELS) {
      const oldest = channels.keys().next().value;
      if (oldest !== undefined) channels.delete(oldest);
    }
    channels.set(key, true);
    return !existed;
  };

  const rememberPlayer = (rawId: string, rawName?: string): boolean => {
    const userId = rawId.trim();
    if (!userId) return false;
    const nextName = rawName?.trim() || userId;
    const prevName = players.get(userId);
    if (prevName === nextName) {
      players.delete(userId);
      players.set(userId, nextName);
      return false;
    }
    if (prevName !== undefined) {
      players.delete(userId);
    } else if (players.size >= MAX_KNOWN_PLAYERS) {
      const oldest = players.keys().next().value;
      if (oldest !== undefined) players.delete(oldest);
    }
    players.set(userId, prevName !== undefined && nextName === userId ? prevName : nextName);
    return prevName === undefined || (nextName !== userId && prevName !== nextName);
  };

  const ensureLoaded = async (): Promise<void> => {
    if (loaded || !state) return;
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const saved = await state.get<PersistedScopes>(SCOPE_STATE_KEY);
          if (saved && typeof saved === 'object') {
            for (const ch of Array.isArray(saved.channels) ? saved.channels : []) {
              if (typeof ch === 'string' && !channels.has(ch)) {
                rememberChannel(ch);
              }
            }
            for (const p of Array.isArray(saved.players) ? saved.players : []) {
              if (p && typeof p.userId === 'string' && !players.has(p.userId)) {
                rememberPlayer(p.userId, typeof p.userName === 'string' ? p.userName : undefined);
              }
            }
          }
        } catch {
          // State read failures degrade gracefully to in-memory tracking.
        } finally {
          loaded = true;
        }
      })();
    }
    await loadPromise;
  };

  const scheduleFlush = (): void => {
    if (!state || dirty) return;
    dirty = true;
    flushChain = flushChain
      .then(async () => {
        await ensureLoaded();
        dirty = false;
        const snapshotChannels = [...channels.keys()].slice(-MAX_KNOWN_CHANNELS);
        const snapshotPlayers = [...players.entries()]
          .slice(-MAX_KNOWN_PLAYERS)
          .map(([userId, userName]) => ({ userId, userName }));
        await state.update<PersistedScopes>(SCOPE_STATE_KEY, (current) => {
          const mergedChannels = new Set<string>();
          for (const ch of Array.isArray(current?.channels) ? current.channels : []) {
            if (typeof ch === 'string' && ch.trim()) mergedChannels.add(ch.trim());
          }
          for (const ch of snapshotChannels) mergedChannels.add(ch);
          const mergedPlayers = new Map<string, string>();
          for (const p of Array.isArray(current?.players) ? current.players : []) {
            if (p && typeof p.userId === 'string' && p.userId.trim()) {
              mergedPlayers.set(p.userId.trim(), typeof p.userName === 'string' && p.userName.trim() ? p.userName.trim() : p.userId.trim());
            }
          }
          for (const p of snapshotPlayers) mergedPlayers.set(p.userId, p.userName);
          return {
            channels: [...mergedChannels].slice(-MAX_KNOWN_CHANNELS),
            players: [...mergedPlayers.entries()]
              .slice(-MAX_KNOWN_PLAYERS)
              .map(([userId, userName]) => ({ userId, userName })),
          };
        });
      })
      .catch(() => {
        dirty = false;
      });
  };

  return {
    recordChannel(key: string): void {
      if (rememberChannel(key)) scheduleFlush();
    },
    recordPlayer(userId: string, userName?: string): void {
      if (rememberPlayer(userId, userName)) scheduleFlush();
    },
    recordTarget(target: DeliveryTarget, sender?: { readonly id?: string; readonly name?: string }): void {
      try {
        const key = channelKey({ target: createDeliveryTarget({ conversation: target }) });
        let changed = rememberChannel(key);
        if (sender?.id) {
          changed = rememberPlayer(sender.id, sender.name) || changed;
        }
        if (changed) scheduleFlush();
      } catch {
        // Ignore malformed conversation targets during passive observation.
      }
    },
    async listChannels(): Promise<readonly string[]> {
      await ensureLoaded();
      return [...channels.keys()];
    },
    async listPlayers(): Promise<readonly KnownGamePlayer[]> {
      await ensureLoaded();
      return [...players.entries()].map(([userId, userName]) => ({ userId, userName }));
    },
  };
}
