import { runWithCommMessage } from '@zhin.js/agent/security';
import { currentCommMessage } from '../src/current-comm-message.js';
import subscriptionsTool from '../agents/github/skills/github-subscriptions/tools/subscriptions/index.js';

function moduleNotFound(message: string): Error {
  return Object.assign(new Error(message), { code: 'ERR_MODULE_NOT_FOUND' });
}

describe('current comm message', () => {
  it('gives tools the message of the running Agent turn', async () => {
    const where = vi.fn(async () => []);
    const client = { database: { models: new Map([['github_subscriptions', { select: () => ({ where }) }]]) } };
    const message = { clientAdapter: 'github', endpointId: 'app', sender: { id: 'person' }, conversation: { id: 'room', kind: 'channel' } };
    const run = () => subscriptionsTool.execute({}, { $client: client, locale: 'en' } as never);

    expect(await runWithCommMessage(message as never, async () => run())).toBe('📭 This channel has no GitHub subscriptions');
    expect(where).toHaveBeenCalledWith({ target_id: 'room', adapter: 'github', endpoint: 'app' });

    where.mockClear();
    await run();
    expect(where).not.toHaveBeenCalled();
  });

  it('has no message when @zhin.js/agent is not installed', async () => {
    await expect(currentCommMessage(() => Promise.reject(moduleNotFound(
      "Cannot find package '@zhin.js/agent' imported from /app/node_modules/@zhin.js/adapter-github/lib/current-comm-message.js",
    )))).resolves.toBeUndefined();
  });

  it.each([
    ['a dependency of the Agent is missing', moduleNotFound(
      "Cannot find package 'ajv' imported from /app/node_modules/@zhin.js/agent/lib/index.js")],
    ['the installed Agent has no build output', moduleNotFound(
      "Cannot find module '/app/node_modules/@zhin.js/agent/lib/security/index.js' imported from /app/plugin.js")],
  ])('reports the failure when %s', async (_case, error) => {
    await expect(currentCommMessage(() => Promise.reject(error))).rejects.toBe(error);
  });
});
