import { adapterFeatureId, type AdapterIndex } from 'zhin.js/adapter';
import type { CapabilityId } from 'zhin.js';
import type { GamePlayer } from '@zhin.js/game-kit';

/** A player plus what their conversation can show. */
export interface TttPlayer extends GamePlayer {
  /**
   * The endpoint renders keyboards as buttons (`messaging.segments.interactive: 'native'`), so the
   * 3×3 keyboard already is the board. Undeclared = false: the board is drawn as text.
   */
  readonly nativeButtons?: boolean;
}

/** Add the button capability the adapter profile declares for this player's conversation (ADR 0044). */
export function withButtonCapability(
  context: { project<T>(feature: typeof adapterFeatureId): T },
  player: GamePlayer,
): TttPlayer {
  const capabilities = context.project<AdapterIndex>(adapterFeatureId)
    .turnCapabilities(player.target.endpoint.id as CapabilityId, { conversation: player.target });
  return Object.freeze({
    ...player,
    nativeButtons: capabilities?.resolved.messaging?.segments?.interactive === 'native',
  });
}
