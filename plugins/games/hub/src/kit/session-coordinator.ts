export interface ActiveGameSession {
  readonly id: string;
  readonly channel_key: string;
}

/** Who asks for the session, and what to call the other players in a refusal. */
export interface GameAvailabilityRequest {
  /** The person who sent the action. Absent: the first of the checked players. */
  readonly actorId?: string;
  readonly names?: Readonly<Record<string, string>>;
}

export interface GameSessionProvider {
  readonly gameId: string;
  getActiveForUser(channelKey: string, userId: string): Promise<ActiveGameSession | null>;
  /** The player's most recently touched session in this channel, finished ones included. */
  getLatestForUser?(channelKey: string, userId: string): Promise<{ readonly updated_at: number } | null>;
  bindAvailability(availability: GameSessionAvailability): void;
}

export interface GameSessionAvailability {
  assertAvailable(
    requestedGameId: string,
    channelKey: string,
    userIds: readonly string[],
    request?: GameAvailabilityRequest,
  ): Promise<void>;
  /** When the player last touched a session of any other game in this channel; 0 = never, Infinity = in one now. */
  lastPlayedElsewhere?(gameId: string, channelKey: string, userId: string): Promise<number>;
}

export type GameTitleResolver = (gameId: string, locale?: Locale) => string | undefined;

/** Sender-facing: command dispatch replies with `format(locale)` when a command lets it propagate. */
export class GameSessionConflictError extends UserFacingError {
  constructor(
    readonly requestedGameId: string,
    readonly activeGameId: string,
    readonly sessionId: string,
    readonly userId: string,
    /** Set when the busy player is not the one who sent the action. */
    readonly otherPlayer?: string,
    readonly titleOf: GameTitleResolver = () => undefined,
    /** Whether typing 「退出」 ends the active game. */
    readonly quitsByText = false,
  ) {
    super(conflictText({ activeGameId, requestedGameId, otherPlayer, titleOf, quitsByText }, 'zh-CN'));
    this.name = 'GameSessionConflictError';
  }

  /** Format at the reply boundary; session admission has no current-user locale. */
  override format(locale?: Locale): string {
    return conflictText(this, locale);
  }
}

function conflictText(
  error: Pick<GameSessionConflictError, 'activeGameId' | 'requestedGameId' | 'otherPlayer' | 'titleOf' | 'quitsByText'>,
  locale?: Locale,
): string {
  const active = error.titleOf(error.activeGameId, locale) ?? error.activeGameId;
  const requested = error.titleOf(error.requestedGameId, locale) ?? error.requestedGameId;
  return error.otherPlayer === undefined
    ? gameMessages(locale)(error.quitsByText ? 'conflict' : 'conflictFinish', { active, requested })
    : gameMessages(locale)('conflictOther', { player: error.otherPlayer, active, requested });
}

/**
 * Immutable cross-game active-session index for one projected generation.
 */
export class GameSessionCoordinator implements GameSessionAvailability {
  readonly #providers: readonly GameSessionProvider[];

  readonly #titleOf: GameTitleResolver | undefined;
  readonly #quitsByText: (gameId: string) => boolean;

  constructor(
    providers: readonly GameSessionProvider[],
    titleOf?: GameTitleResolver,
    quitsByText: (gameId: string) => boolean = () => false,
  ) {
    this.#titleOf = titleOf;
    this.#quitsByText = quitsByText;
    this.#providers = Object.freeze([...providers]);
  }

  async assertAvailable(
    requestedGameId: string,
    channelKey: string,
    userIds: readonly string[],
    request: GameAvailabilityRequest = {},
  ): Promise<void> {
    const actorId = request.actorId ?? userIds[0];
    for (const provider of this.#providers) {
      if (provider.gameId === requestedGameId) continue;
      for (const userId of new Set(userIds.filter(Boolean))) {
        const active = await provider.getActiveForUser(channelKey, userId);
        if (active) {
          throw new GameSessionConflictError(
            requestedGameId,
            provider.gameId,
            active.id,
            userId,
            userId === actorId ? undefined : request.names?.[userId]?.trim() || userId,
            this.#titleOf,
            this.#quitsByText(provider.gameId),
          );
        }
      }
    }
  }

  async lastPlayedElsewhere(gameId: string, channelKey: string, userId: string): Promise<number> {
    const latest = await Promise.all(this.#providers
      .filter(provider => provider.gameId !== gameId)
      .map(async provider => await provider.getActiveForUser(channelKey, userId) ? Number.POSITIVE_INFINITY
        : (await provider.getLatestForUser?.(channelKey, userId))?.updated_at ?? 0));
    return Math.max(0, ...latest);
  }

}
import type { Locale } from '@zhin.js/kernel';
import { UserFacingError } from '@zhin.js/core/feature/command';
import { gameMessages } from './messages.js';
