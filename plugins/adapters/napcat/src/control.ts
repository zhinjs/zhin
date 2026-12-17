import { createRecallEndpointControl, type EndpointControl, type PendingRpcRequest } from 'zhin.js/adapter';

/**
 * Recall + group message reactions. NapCat `set_msg_emoji_like` takes a QQ face id; `set: false` takes
 * the account's reaction back.
 */
export function createNapCatEndpointControl(
  requestApi: (request: PendingRpcRequest) => Promise<unknown>,
  recall: (messageId: string, signal?: AbortSignal) => Promise<void>,
): EndpointControl {
  const react = async (messageId: string, emoji: string, set: boolean, signal?: AbortSignal) => {
    const id = Number(messageId);
    if (!messageId || !Number.isFinite(id) || !emoji.trim()) return false;
    await requestApi({ action: 'set_msg_emoji_like', params: { message_id: id, emoji_id: emoji.trim(), set }, signal });
    return true;
  };
  return Object.freeze<EndpointControl>({
    ...createRecallEndpointControl(recall),
    addReaction: async ({ message, emoji, signal }) => (await react(message.id, emoji, true, signal)) ? emoji.trim() : null,
    removeReaction: async ({ message, reactionId, signal }) => { await react(message.id, reactionId, false, signal); },
  });
}
