import { invokeGameCommand } from '../../../../packages/game-kit/tests/command-operation-fixture.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCommandDefinition } from 'zhin.js/command';
import { DisposeStack, outboundHostToken } from 'zhin.js';
import plugin from '../plugin.ts';
import gameCommand from '../commands/ttt/[[action]]/index.ts';
import { TTT_HELP } from '../src/index.js';
import {
  createMemoryGameServices,
  plainTextFromSendContent,
  type GameReply,
} from '@zhin.js/game-kit';
import { gameServicesToken } from '../src/runtime-store.js';
import { createAdapterFixture } from './adapter-fixture.js';
import { createServices } from '../src/session-service.js';
let services: ReturnType<typeof createServices>;

const emptyCtx = {
  owner: {} as never,
  generation: 0,
  config: {},
  use: () => services,
  project: () => createAdapterFixture(),
  args: [] as string[],
  params: {} as Record<string, string | number | boolean>,
  input: { conversation: { endpoint: { adapter: 'synthetic', id: 'test-account' }, kind: 'private', id: 'alice' }, sender: { id: 'alice', name: 'Alice' }, content: '' } as never,
};

describe('@zhin.js/plugin-tic-tac-toe runtime (slice-2)', () => {
  beforeEach(() => {
    services = createMemoryGameServices(['ttt_sessions', 'ttt_queue', 'ttt_moves', 'ttt_spectators'], createServices);
  });

  it('defines a valid Plugin Runtime entry', () => {
    expect(plugin.name).toBe('tic-tac-toe');
  });

  it('brands ttt command', () => {
    expect(parseCommandDefinition(gameCommand)).toBe(gameCommand);
  });

  it('help action returns help text', async () => {
    const result = await invokeGameCommand(gameCommand, {
      ...emptyCtx,
      params: {},
    });
    expect(String(result)).toBe(TTT_HELP);
  });

  it('bot action returns an interactive board', async () => {
    const result = await invokeGameCommand(gameCommand, {
      ...emptyCtx,
      params: { action: 'bot' },
    });
    expect(plainTextFromSendContent(result as GameReply)).toMatch(/开局|先手|井字/);
    expect((result as unknown[]).some((part) =>
      (part as { type?: string }).type === 'keyboard')).toBe(true);
  });

  it('pushes turn updates to subscribed spectators', async () => {
    const lifecycle = new DisposeStack();
    const send = vi.fn().mockResolvedValue('message-1');
    let runtimeServices: ReturnType<typeof createServices> | undefined;
    const resources = {
      provide(token: unknown, value: unknown) {
        if (token === gameServicesToken) {
          runtimeServices = value as ReturnType<typeof createServices>;
        }
      },
      has: (token: unknown) => token === outboundHostToken,
      use: (token: unknown) => {
        if (token === outboundHostToken) return { sendTarget: send };
        throw new Error('missing resource');
      },
    };
    await plugin.setup?.({
      plugin: {
        id: 'tic-tac-toe',
        instanceKey: 'tic-tac-toe',
        root: 'tic-tac-toe',
        role: 'root',
      },
      config: { get: () => ({}) },
      resources: resources as never,
      lifecycle,
      handoff: {} as never,
      addGame: vi.fn(),
    });
    const message = { target: { endpoint: { adapter: 'sandbox', id: 'default' }, kind: 'group', id: 'room' },
sender: { id: 'alice', name: 'Alice' } };
    const session = await runtimeServices!.session.createSession({
      message,
      playerX: 'alice',
      playerO: 'bob',
      playerXName: 'Alice',
      playerOName: 'Bob',
      boardJson: JSON.stringify(Array.from({ length: 9 }, () => 0)),
    });
    await runtimeServices!.session.addSpectator(session.id, 'watcher');

    await runtimeServices!.session.updateSession(session.id, {
      turn: 2,
      move_count: 1,
    });

    expect(send).toHaveBeenCalledWith({ endpoint: message.target.endpoint, kind: 'private', id: 'watcher' }, expect.any(String));
    await lifecycle.dispose();
  });
});
