import { describe, expect, it, vi } from 'vitest';
import { resolveGroupSuiteConfig } from '../src/config.js';
import { getTeachModel } from '../src/db-store.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';
import { createGroupSuiteRuntime } from '../src/runtime-state.js';
import { resolveContextKey } from '../src/shared-runtime.js';
import { teachAdd, tryTeachReply } from '../src/teach-lib.js';

const baseInput = {
  locale: 'zh-CN' as const,
  content: '',
  conversation: { kind: 'group' as const, id: 'g1', endpoint: { adapter: 'sandbox', id: 'bot' } },
  sender: { id: 'u1', name: 'Tester' },
};

describe('group-suite teachAdd & teachCooldowns regressions', () => {
  it('keeps exact and regex rules with the same question separate and updates regex duplicates in place', async () => {
    const cfg = resolveGroupSuiteConfig({ teachAllowRegex: true, teachMaxPerGroup: 10 });
    const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
    const QA = getTeachModel(runtime.db)!;

    await teachAdd(baseInput, cfg, 'hello|regex-v1', true, runtime);
    await teachAdd(baseInput, cfg, 'hello|exact-v1', false, runtime);

    const ctx = resolveContextKey(baseInput);
    let rows = (await QA.select().where({ context_type: ctx.type, context_id: ctx.id })) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.is_regex === 1)?.answer).toBe('regex-v1');
    expect(rows.find((r) => r.is_regex === 0)?.answer).toBe('exact-v1');

    // Updating the regex rule must update in place, not insert a duplicate row.
    await teachAdd(baseInput, cfg, 'hello|regex-v2', true, runtime);
    rows = (await QA.select().where({ context_type: ctx.type, context_id: ctx.id })) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.is_regex === 1)?.answer).toBe('regex-v2');
    expect(rows.find((r) => r.is_regex === 0)?.answer).toBe('exact-v1');
  });

  it('allows updating an existing exact or regex rule even when teachMaxPerGroup is reached', async () => {
    const cfg = resolveGroupSuiteConfig({ teachAllowRegex: true, teachMaxPerGroup: 2 });
    const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
    const QA = getTeachModel(runtime.db)!;

    await teachAdd(baseInput, cfg, 'ping|pong1', false, runtime);
    await teachAdd(baseInput, cfg, '^hi$|hello1', true, runtime);

    // Group is now at limit (2/2): new rule is rejected, updates succeed.
    const limitReply = await teachAdd(baseInput, cfg, 'newq|newa', false, runtime);
    expect(String(limitReply)).toContain('上限 (2)');

    await teachAdd(baseInput, cfg, 'ping|pong2', false, runtime);
    await teachAdd(baseInput, cfg, '^hi$|hello2', true, runtime);

    const ctx = resolveContextKey(baseInput);
    const rows = (await QA.select().where({ context_type: ctx.type, context_id: ctx.id })) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.question === 'ping')?.answer).toBe('pong2');
    expect(rows.find((r) => r.question === '^hi$')?.answer).toBe('hello2');
  });

  it('prunes expired entries from runtime.teachCooldowns on reply', async () => {
    const cfg = resolveGroupSuiteConfig({ teachAllowRegex: false, teachCooldownMs: 1_000 });
    const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      await teachAdd(baseInput, cfg, 'q1|a1', false, runtime);
      await teachAdd(baseInput, cfg, 'q2|a2', false, runtime);

      expect(await tryTeachReply({ ...baseInput, content: 'q1' }, cfg, runtime)).toBe('a1');
      expect(runtime.teachCooldowns.size).toBe(1);

      // Advance past cooldown window and trigger q2; expired q1 entry should be pruned.
      vi.setSystemTime(12_000);
      expect(await tryTeachReply({ ...baseInput, content: 'q2' }, cfg, runtime)).toBe('a2');
      expect(runtime.teachCooldowns.size).toBe(1);
      expect([...runtime.teachCooldowns.keys()][0]).toContain('"q2"');
    } finally {
      vi.useRealTimers();
    }
  });
});
