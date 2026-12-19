import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveGroupSuiteConfig } from '../src/config.js';
import { getTeachModel } from '../src/db-store.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';
import { createGroupSuiteRuntime } from '../src/runtime-state.js';
import { resolveContextKey } from '../src/shared-runtime.js';
import {
  TEACH_RULES_MAX_CONTEXTS,
  TEACH_RULES_TTL_MS,
  teachAdd,
  teachForget,
  tryTeachReply,
} from '../src/teach-lib.js';

const conversation = { kind: 'group' as const, id: 'g1', endpoint: { adapter: 'sandbox', id: 'bot' } };
const input = (content: string, id = 'g1') => ({
  locale: 'zh-CN' as const,
  content,
  conversation: { ...conversation, id },
  sender: { id: 'u1', name: 'Tester' },
});

function setup(options: Record<string, unknown> = {}) {
  const cfg = resolveGroupSuiteConfig({ teachAllowRegex: true, teachCooldownMs: 0, ...options });
  const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
  const QA = getTeachModel(runtime.db)!;
  const select = vi.spyOn(QA, 'select');
  return { cfg, runtime, QA, select };
}

afterEach(() => { vi.useRealTimers(); });

describe('group-suite teach rules are cached per conversation', () => {
  it('reads the table once for many messages in a conversation without rules', async () => {
    const { cfg, runtime, select } = setup();
    for (let i = 0; i < 20; i += 1) expect(await tryTeachReply(input(`chat ${i}`), cfg, runtime)).toBeNull();
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('answers a rule taught after the empty list was cached, and forgets a removed one', async () => {
    const { cfg, runtime } = setup();
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBeNull();
    await teachAdd(input(''), cfg, 'ping|pong', false, runtime);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBe('pong');
    await teachAdd(input(''), cfg, 'ping|pong2', false, runtime);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBe('pong2');
    await teachForget(input(''), 'ping', runtime);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBeNull();
  });

  it('keeps exact rules ahead of regex rules and matches regex from memory', async () => {
    const { cfg, runtime } = setup();
    await teachAdd(input(''), cfg, '^p.*$|regex', true, runtime);
    await teachAdd(input(''), cfg, 'ping|exact', false, runtime);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBe('exact');
    expect(await tryTeachReply(input('pong'), cfg, runtime)).toBe('regex');
    expect(await tryTeachReply(input('x'.repeat(201)), cfg, runtime)).toBeNull();
  });

  it('counts every hit even though the row comes from the cache', async () => {
    const { cfg, runtime, QA } = setup();
    await teachAdd(input(''), cfg, 'ping|pong', false, runtime);
    for (let i = 0; i < 3; i += 1) await tryTeachReply(input('ping'), cfg, runtime);
    const rows = await QA.select().where({ question: 'ping' });
    expect(rows[0]?.hit_count).toBe(3);
  });

  it('sees rows written outside the plugin once the TTL has passed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { cfg, runtime, QA } = setup();
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBeNull();
    const ctx = resolveContextKey(input('ping'));
    await QA.insert({ question: 'ping', answer: 'outside', is_regex: 0, context_type: ctx.type, context_id: ctx.id, hit_count: 0 });
    vi.setSystemTime(1_000_000 + TEACH_RULES_TTL_MS - 1);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBeNull();
    vi.setSystemTime(1_000_000 + TEACH_RULES_TTL_MS);
    expect(await tryTeachReply(input('ping'), cfg, runtime)).toBe('outside');
  });

  it('keeps a bounded number of conversations', async () => {
    const { cfg, runtime } = setup();
    for (let i = 0; i < TEACH_RULES_MAX_CONTEXTS + 5; i += 1) await tryTeachReply(input('hi', `g${i}`), cfg, runtime);
    expect(runtime.teachRules.size).toBe(TEACH_RULES_MAX_CONTEXTS);
  });
});
