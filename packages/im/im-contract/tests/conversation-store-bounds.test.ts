import { MemoryConversationEventStore } from '../src/index.js';

describe('MemoryConversationEventStore bounds', () => {
  it('keeps interaction answers bounded like the events and remembers the newest', async () => {
    const store = new MemoryConversationEventStore();
    const conversation = { endpoint: { id: 'main', adapter: 'icqq' }, kind: 'group' as const, id: 'g1' };
    const total = 10_050;
    for (let i = 0; i < total; i += 1) {
      await store.append({ eventId: `answer:${i}`, type: 'message.interaction_answered', conversation, timestamp: i, message: { conversation, id: `m-${i}` } });
    }
    const refs = [0, 49, 50, total - 1].map(i => ({ conversation, id: `m-${i}` }));
    const answered = await store.listInteractionAnswered(refs);
    expect(answered.size).toBe(2);
  });
});
