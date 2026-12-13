import { createMemoryContextRepository } from '../../src/memory/context-repository.js';
import { createUserMessage } from '../../src/llm/index.js';

describe('MemoryContextRepository bounds (ai.sessions.useDatabase: false)', () => {
  it('keeps at most 2000 rows per session and still loads the newest tail', async () => {
    const { repository, sessionStore } = createMemoryContextRepository({ tailMessageLimit: 3 });
    const session = await sessionStore.getOrCreateActive({ session_key: 'test:group:g1' });
    for (let batch = 0; batch < 21; batch += 1) {
      await repository.appendMessages(session.session_id, Array.from({ length: 100 }, (_, i) =>
        createUserMessage(`message ${batch * 100 + i}`, undefined, batch * 100 + i)));
    }
    const rows = await repository.loadMessageRows(session.session_id);
    expect(rows).toHaveLength(2000);
    expect(rows[0]!.id).toBe(101);
    const loaded = await repository.loadContext(session.session_id);
    expect(loaded.messages).toHaveLength(3);
    const last = loaded.messages.at(-1)!;
    expect('content' in last && JSON.stringify(last.content)).toContain('message 2099');
  });
});
