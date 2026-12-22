import { describe, expect, it } from 'vitest';
import type { AdapterCapabilityProfile } from 'zhin.js/adapter';
import { createMemoryGameServices } from '@zhin.js/game-kit';
import { invokeGameCommand } from '../../../../packages/game-kit/tests/command-operation-fixture.js';
import gameCommand from '../commands/ttt/[[action]]/index.ts';
import middleware from '../middlewares/ttt-choice/index.ts';
import { createServices, type SessionServices } from '../src/session-service.js';
import { createAdapterFixture } from './adapter-fixture.js';

const interactive = (mode: 'native' | 'text') => ({
  messaging: { segments: { outboundMedia: ['url'], interactive: mode } },
}) as const;

/** Start a game through the command, then move through the middleware; returns the text of both boards. */
async function play(
  profile: AdapterCapabilityProfile | undefined,
  { adapter = 'test', kind = 'private' }: { adapter?: string; kind?: 'private' | 'group' } = {},
): Promise<string[]> {
  const services: SessionServices = createMemoryGameServices(
    ['ttt_sessions', 'ttt_queue', 'ttt_moves', 'ttt_spectators'], createServices);
  const sent: unknown[] = [];
  const context = {
    owner: {}, generation: 0, config: {}, args: [],
    use: () => services,
    project: () => createAdapterFixture(profile),
  };
  const input = {
    conversation: { endpoint: { adapter, id: 'account' }, kind, id: 'room' },
    sender: { id: 'alice', name: 'Alice' },
    content: '5',
    $reply: async (content: unknown) => { sent.push(content); },
  };
  sent.push(await invokeGameCommand(gameCommand, { ...context, params: { action: 'bot' }, input }));
  await middleware.handle({ ...context, input } as never, async () => { throw new Error('move was not consumed'); });
  expect(sent).toHaveLength(2);
  return sent.map((content) => {
    const parts = content as Array<{ type?: string; data?: { text?: string } }>;
    expect(parts.some(part => part.type === 'keyboard')).toBe(true);
    return parts.map(part => part.type === 'text' ? part.data?.text ?? '' : '').join('\n');
  });
}

const TEXT_BOARD = '-+-+-';

describe('tic-tac-toe board follows the declared button capability (ADR 0044)', () => {
  it('shows only the buttons where keyboards render natively', async () => {
    for (const text of await play({ default: interactive('native') })) expect(text).not.toContain(TEXT_BOARD);
  });

  it('draws the text board where keyboards degrade to text', async () => {
    for (const text of await play({ default: interactive('text') })) expect(text).toContain(TEXT_BOARD);
  });

  it('draws the text board when nothing is declared, whatever the adapter is called', async () => {
    for (const text of await play(undefined, { adapter: 'qq' })) expect(text).toContain(TEXT_BOARD);
    for (const text of await play({}, { adapter: 'qq' })) expect(text).toContain(TEXT_BOARD);
  });

  it('reads the section of the conversation kind', async () => {
    const profile = { default: interactive('native'), group: interactive('text') };
    for (const text of await play(profile, { kind: 'group' })) expect(text).toContain(TEXT_BOARD);
    for (const text of await play(profile)) expect(text).not.toContain(TEXT_BOARD);
  });
});
