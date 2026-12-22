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

describe('rps restart preserves completed session status', () => {
  it('leaves completed won/lost rows untouched on restart and aborts active rows', async () => {
    const services = createMemoryGameServices(['rps_sessions'], createServices);
    const player = makePlayer();

    const won = await services.createSession(player);
    await services.updateSession(won.id, { status: 'won', player_wins: 2 });
    await handleChoice(services, player, won.id, 'restart');
    expect((await services.getById(won.id))!.status).toBe('won');

    const active = (await services.getActiveForUser(won.channel_key, 'u1'))!;
    expect(active.id).not.toBe(won.id);
    await handleChoice(services, player, active.id, 'restart');
    expect((await services.getById(active.id))!.status).toBe('aborted');
  });
});
