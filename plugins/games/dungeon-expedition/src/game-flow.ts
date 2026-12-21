import { createTranslator, resolveLocale } from 'zhin.js/i18n';
import {
  GameSessionConflictError,
  SessionRevisionConflictError,
  channelKey,
  type GamePlayer,
  type GameReply,
} from '@zhin.js/game-kit';
import {
  DungeonRuleError,
  type DungeonAction,
} from './engine.js';
import type { DungeonSessionRow } from './models.js';
import {
  type SessionService,
  stateFromSession,
} from './session-service.js';
import {
  buildDungeonAbortConfirm,
  buildDungeonView,
  hasPendingAbort,
  parseDungeonSessionToken,
} from './view.js';

export async function startDungeon(
  service: SessionService,
  message: GamePlayer,
): Promise<GameReply> {
  return service.runInScope({ scope: channelKey(message), run: async () => {
    const active = await service.getActiveByChannel(channelKey(message));
    if (active) return buildDungeonView(active, stateFromSession(active), message.target.kind);
    try {
      const session = await service.createSession(message);
      return buildDungeonView(session, stateFromSession(session), message.target.kind);
    } catch (error) {
      if (error instanceof GameSessionConflictError) return error.format(message.locale);
      throw error;
    }
  } });
}

export async function continueDungeon(
  service: SessionService,
  message: GamePlayer,
): Promise<GameReply> {
  return service.runInScope({ scope: channelKey(message), run: async () => {
    const locale = resolveLocale(message.locale);
    const session = await service.getActiveByChannel(channelKey(message));
    if (!session) return messages(locale)('text1');
    return buildDungeonView(session, stateFromSession(session), message.target.kind);
  } });
}

export async function handleDungeonChoice(
  service: SessionService,
  message: GamePlayer,
  sessionToken: string,
  choiceId: string,
): Promise<GameReply> {
  return service.runInScope({ scope: channelKey(message), run: async () => {
    let locale = resolveLocale(message.locale);
    const token = parseDungeonSessionToken(sessionToken);
    if (!token) return messages(locale)('text2');
    const session = await service.getById(token.sessionId);
    if (!session || session.channel_key !== channelKey(message)) {
      return messages(locale)('text3');
    }
    locale = resolveLocale(session.locale);
    const state = stateFromSession(session);
    if (choiceId === 'status') {
      // 「继续远征」 on a pending end confirmation withdraws it, so a later 「确认结束」 cannot end.
      if (state.ownerId === message.sender.id && token.revision === session.revision && hasPendingAbort(session, state)) {
        try {
          const updated = await service.setPendingAbort(session.id, session.revision, message.sender.id, false);
          return buildDungeonView(updated, stateFromSession(updated), message.target.kind);
        } catch (error) {
          if (!(error instanceof SessionRevisionConflictError)) throw error;
        }
      }
      return buildDungeonView(session, state, message.target.kind);
    }
    // #1250: ending asks the leader to confirm first. The request is recorded at a new session
    // revision and the confirmation card carries that revision, so only that card (or the
    // leader's text reply while it is the latest state) can end the expedition.
    if (choiceId === 'abort' && session.status === 'active') {
      if (state.ownerId !== message.sender.id) return messages(locale)('leaderOnlyEnd');
      try {
        const requested = await service.setPendingAbort(session.id, token.revision, message.sender.id, true);
        return buildDungeonAbortConfirm(requested, stateFromSession(requested), message.target.kind);
      } catch (error) {
        if (!(error instanceof SessionRevisionConflictError)) throw error;
        return staleView(service, session.id, locale, message);
      }
    }
    if (choiceId === 'abort_confirm' && session.status === 'active') {
      if (state.ownerId !== message.sender.id) return messages(locale)('leaderOnlyEnd');
      if (token.revision !== session.revision || !hasPendingAbort(session, state)) return messages(locale)('confirmExpired');
    }
    if (choiceId === 'restart') {
      if (session.status === 'active') return messages(locale)('text4');
      if (session.owner_id !== message.sender.id) return messages(locale)('text5');
      return startDungeon(service, message);
    }
    const action = actionFromChoice(choiceId, message);
    if (!action) return messages(locale)('text6');
    try {
      const result = await service.performAction({
        sessionId: session.id,
        actorId: message.sender.id,
        actorName: message.sender.name?.trim() || message.sender.id,
        action,
        expectedRevision: token.revision,
        actionId: `${session.id}:${token.revision}:${message.sender.id}:${choiceId}`,
      });
      return buildDungeonView(
        result.session,
        stateFromSession(result.session),
        message.target.kind,
      );
    } catch (error) {
      if (error instanceof DungeonRuleError) return error.message;
      if (error instanceof GameSessionConflictError) return error.format(locale);
      if (error instanceof SessionRevisionConflictError) return staleView(service, session.id, locale, message);
      throw error;
    }
  } });
}

/** The latest view after a stale button, prefixed with the "state changed" notice. */
async function staleView(service: SessionService, sessionId: string, locale: ReturnType<typeof resolveLocale>, message: GamePlayer): Promise<GameReply> {
  const latest = await service.getById(sessionId);
  if (!latest) return messages(locale)('text7');
  const view = buildDungeonView(latest, stateFromSession(latest), message.target.kind);
  return Array.isArray(view) ? [messages(locale)('text8'), ...view] : [messages(locale)('text8'), view];
}

export function commandActionId(
  session: DungeonSessionRow,
  actorId: string,
  choiceId: string,
): string {
  return `${session.id}:${session.revision}:${actorId}:${choiceId}`;
}

function actionFromChoice(
  choiceId: string,
  message: GamePlayer,
): DungeonAction | null {
  if (choiceId === 'join') {
    return {
      type: 'join',
      name: message.sender.name?.trim() || message.sender.id,
    };
  }
  if (choiceId === 'ready') return { type: 'ready' };
  if (choiceId === 'start') return { type: 'start' };
  if (choiceId === 'explore') return { type: 'explore' };
  if (choiceId === 'attack') return { type: 'attack' };
  if (choiceId === 'defend') return { type: 'defend' };
  if (choiceId === 'potion') return { type: 'potion' };
  if (choiceId === 'abort_confirm') return { type: 'abort' };
  return null;
}

const messages = createTranslator({
  "zh-CN": {
    confirmExpired: "这次结束确认已失效（之后队伍有了新动作或已选择继续）。要结束请重新点「结束」。",
    leaderOnlyEnd: "只有队长可以结束整支远征。",
    text1: "当前频道没有进行中的地牢远征。",
    text2: "无效的地牢操作。",
    text3: "远征不存在，或不属于当前频道。",
    text4: "当前远征尚未结束。",
    text5: "只有原队长可以重新创建远征。",
    text6: "未知的地牢操作。",
    text7: "远征状态已变化，请重新打开当前界面。",
    text8: "操作来自旧回合，已为你刷新最新状态。",
  },
  en: {
    confirmExpired: "That end confirmation has lapsed (the party has acted or chose to keep going). Choose End again to end the expedition.",
    leaderOnlyEnd: "Only the leader may end the expedition.",
    text1: "There is no active dungeon expedition in this channel.",
    text2: "Invalid dungeon action.",
    text3: "The expedition does not exist or belongs to another channel.",
    text4: "The current expedition has not ended.",
    text5: "Only the original leader may restart the expedition.",
    text6: "Unknown dungeon action.",
    text7: "The expedition state changed. Reopen its current view.",
    text8: "This action was from an earlier turn. The latest state is shown below.",
  },
});
