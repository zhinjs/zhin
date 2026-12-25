import type { Models } from '@zhin.js/core';
import {
  SessionActionGate,
  VersionedSessionService,
  generateCompactId,
  type GamePlayer,
  type GameSessionDatabase,
  type InMemoryGameDb,
  type InMemoryGameModel,
  type SessionMutationResult,
} from '@zhin.js/plugin-game-hub/kit';
import type { TttModelName, TttSessionRow, TttSessionStatus } from './models.js';
import { BOT_ID } from './player-label.js';

/** 井字棋服务使用的数据库实例（Models 经 models.ts 模块增强） */
export type TttDatabase = InMemoryGameDb;

type TttModel<K extends TttModelName> = Omit<InMemoryGameModel, 'findAll' | 'findOne'> & {
  findAll(query?: Record<string, unknown>): Promise<Models[K][]>;
  findOne(query?: Record<string, unknown>): Promise<Models[K] | null>;
};

export type TttPlayerRef = { id: string; displayName: string };

/** 排队行过期时间（超时未匹配的排队视为失效） */
export const QUEUE_TTL_MS = 10 * 60 * 1000;

function getModel<K extends TttModelName>(db: TttDatabase, name: K): TttModel<K> {
  const model = db.models.get(name);
  if (!model) {
    throw new Error(`Model ${name} is not registered`);
  }
  return model as TttModel<K>;
}

export class QueueService {
  /** 同频道匹配串行化：并发 join→tryMatch 不得读到同一对玩家双开局。 */
  readonly #matchGate = new SessionActionGate();

  constructor(private readonly db: TttDatabase) {}

  /** 清掉频道内过期排队行（ttt_queue 无 TTL，靠 join 时顺带清理） */
  private async pruneExpired(channel: string): Promise<void> {
    const q = getModel(this.db, 'ttt_queue');
    const cutoff = Date.now() - QUEUE_TTL_MS;
    const rows = await q.findAll({ channel_key: channel });
    for (const row of rows) {
      if (row.joined_at < cutoff) {
        await q.deleteWhere({ channel_key: channel, user_id: row.user_id });
      }
    }
  }

  async join(
    channel: string,
    userId: string,
    displayName?: string,
  ): Promise<{ queued: boolean; position: number }> {
    const q = getModel(this.db, 'ttt_queue');
    await this.pruneExpired(channel);
    const existing = await q.findAll({ channel_key: channel, user_id: userId });
    const all = await q.findAll({ channel_key: channel });
    all.sort((a, b) => a.joined_at - b.joined_at);
    if (existing.length > 0) {
      return { queued: true, position: all.findIndex((r) => r.user_id === userId) + 1 };
    }
    const name = displayName?.trim() || '';
    await q.create({ channel_key: channel, user_id: userId, user_name: name, joined_at: Date.now() });
    const after = await q.findAll({ channel_key: channel });
    after.sort((a, b) => a.joined_at - b.joined_at);
    return { queued: true, position: after.length };
  }

  async leave(channel: string, userId: string): Promise<boolean> {
    const q = getModel(this.db, 'ttt_queue');
    const rows = await q.findAll({ channel_key: channel, user_id: userId });
    if (rows.length === 0) return false;
    await q.deleteWhere({ channel_key: channel, user_id: userId });
    return true;
  }

  async list(channel: string): Promise<string[]> {
    await this.pruneExpired(channel);
    const rows = await getModel(this.db, 'ttt_queue').findAll({ channel_key: channel });
    return rows.sort((a, b) => a.joined_at - b.joined_at).map((r) => r.user_id);
  }

  /** `isFree`: someone who started another game while waiting is dropped instead of blocking the pair. */
  async tryMatch(
    channel: string,
    isFree: (userId: string) => Promise<boolean> = async () => true,
  ): Promise<[TttPlayerRef, TttPlayerRef] | null> {
    // 读-删-读非原子：两个并发调用者可能拿到同一对玩家。按频道串行后，
    // 第二个调用者读到的是匹配后的队列（前两名已被删除），自然落空。
    return this.#matchGate.run(`ttt-queue:${channel}`, async () => {
      const q = getModel(this.db, 'ttt_queue');
      const waiting = await q.findAll({ channel_key: channel });
      waiting.sort((a, b) => a.joined_at - b.joined_at);
      const rows: typeof waiting = [];
      for (const row of waiting) {
        if (rows.length === 2) break;
        if (await isFree(row.user_id)) rows.push(row);
        else await q.deleteWhere({ channel_key: channel, user_id: row.user_id });
      }
      if (rows.length < 2) return null;
      // 只删除匹配到的两人，保留队列中其余的等待者
      await q.deleteWhere({ channel_key: channel, user_id: rows[0]!.user_id });
      await q.deleteWhere({ channel_key: channel, user_id: rows[1]!.user_id });
      const toRef = (userId: string, userName: string) => ({
        id: userId,
        displayName: userName.trim() || userId,
      });
      return [
        toRef(rows[0]!.user_id, rows[0]!.user_name),
        toRef(rows[1]!.user_id, rows[1]!.user_name),
      ];
    });
  }

  async count(channel: string): Promise<number> {
    return (await this.list(channel)).length;
  }
}

export function sessionId(): string {
  return generateCompactId('s');
}

export class SessionService extends VersionedSessionService<TttSessionRow> {
  constructor(private readonly db: TttDatabase) {
    super(db as unknown as GameSessionDatabase<TttSessionRow>, {
      gameId: 'ttt',
      table: 'ttt_sessions',
      userFields: ['player_x', 'player_o'],
      projectOutcomes: (session) => {
        if (session.status !== 'won' && session.status !== 'draw') return [];
        return [
          {
            id: session.player_x,
            name: session.player_x_name,
            mark: 1,
          },
          {
            id: session.player_o,
            name: session.player_o_name,
            mark: 2,
          },
        ]
          .filter((player) => player.id !== BOT_ID)
          .map((player) => ({
            userId: player.id,
            userName: player.name,
            result: session.status === 'draw'
              ? 'draw' as const
              : session.winner === player.mark
                ? 'won' as const
                : 'lost' as const,
            score: session.status === 'won' && session.winner === player.mark
              ? 20
              : undefined,
          }));
      },
    });
  }

  async createSession(input: {
    message: GamePlayer;
    playerX: string;
    playerO: string;
    playerXName?: string;
    playerOName?: string;
    boardJson: string;
  }): Promise<TttSessionRow> {
    const now = Date.now();
    const id = sessionId();
    const row: Omit<TttSessionRow, 'channel_key' | 'adapter' | 'endpoint' | 'channel_type' | 'channel_id'> = {
      id,
      locale: input.message.locale ?? 'zh-CN',
      player_x: input.playerX,
      player_o: input.playerO,
      player_x_name: input.playerXName?.trim() || input.playerX,
      player_o_name: input.playerOName?.trim() || input.playerO,
      board: input.boardJson,
      turn: 1,
      status: 'active',
      winner: 0,
      move_count: 0,
      revision: 0,
      processed_actions: '[]',
      updated_at: now,
      created_at: now,
    };
    return this.createRow({ target: input.message.target, fields: row, actorId: input.message.sender.id,
      names: { [row.player_x]: row.player_x_name, [row.player_o]: row.player_o_name } });
  }

  /**
   * 落子写路径：乐观锁（expectedRevision）+ actionId 幂等 + 进程内按会话串行
   * （VersionedSessionService.mutateSession）。仅 applied 时补记 ttt_moves 流水
   * —— 提前插入会让冲突/重试产生孤儿行。
   */
  async performMove(input: {
    readonly sessionId: string;
    readonly playerId: string;
    readonly cell: number;
    readonly expectedRevision: number;
    readonly boardJson: string;
    readonly moveCount: number;
    readonly nextTurn: number;
    readonly status: TttSessionStatus;
    readonly winner: number;
  }): Promise<SessionMutationResult<TttSessionRow>> {
    return this.mutateSession(input.sessionId, {
      actionId: `${input.sessionId}:${input.expectedRevision}:${input.playerId}:${input.cell}`,
      expectedRevision: input.expectedRevision,
      apply: {
        board: input.boardJson,
        move_count: input.moveCount,
        turn: input.nextTurn,
        status: input.status,
        winner: input.winner,
      },
      writer: request => this.db.transaction(async transaction => {
        const sessions = getModel(transaction, 'ttt_sessions');
        const changed = await sessions.updateWhere({ ...request.where }, { ...request.patch });
        if (changed === 0) return null;
        await getModel(transaction, 'ttt_moves').create({ session_id: input.sessionId, player_id: input.playerId,
          cell: input.cell, move_index: input.moveCount, created_at: Date.now() });
        return sessions.findOne({ id: input.sessionId });
      }),
    });
  }

  async addSpectator(sessionId: string, userId: string): Promise<void> {
    const sp = getModel(this.db, 'ttt_spectators');
    const existing = await sp.findOne({ session_id: sessionId, user_id: userId });
    if (existing) return;
    await sp.create({ session_id: sessionId, user_id: userId, joined_at: Date.now() });
  }

  async listSpectators(sessionId: string): Promise<string[]> {
    const rows = await getModel(this.db, 'ttt_spectators').findAll({ session_id: sessionId });
    return rows.map((r) => r.user_id);
  }

}

export type SessionServices = { queue: QueueService; session: SessionService };

export function createServices(db: TttDatabase): SessionServices {
  return { queue: new QueueService(db), session: new SessionService(db) };
}
