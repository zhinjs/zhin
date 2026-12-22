import { describe, expect, it } from 'vitest';
import { createMemoryGameServices } from '@zhin.js/plugin-game-hub/kit';
import { handleChoice } from '../src/game-flow.js';
import { createServices } from '../src/session-service.js';

function makePlayer(senderId = 'u1') {
  return {
    target: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group' as const, id: 'g1' },
    conversation: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group' as const, id: 'g1' },
    sender: { id: senderId, name: senderId },
    locale: 'zh-CN' as const,
  };
}

describe('blackjack restart preserves completed session status', () => {
  it.each(['won', 'lost', 'draw'] as const)(
    'does not overwrite a %s session to aborted on restart',
    async (finalStatus) => {
      const services = createMemoryGameServices(['bj_sessions'], createServices);
      const player = makePlayer();
      const finished = await services.createSession(player);
      await services.updateSession(finished.id, { status: finalStatus });

      await handleChoice(services, player, finished.id, 'restart');

      const after = (await services.getById(finished.id))!;
      expect(after.status).toBe(finalStatus);
    },
  );
});
