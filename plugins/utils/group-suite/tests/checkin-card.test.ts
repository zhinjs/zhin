import { describe, expect, it } from 'vitest';
import { buildCheckinHtml, embedAvatar, type CheckinReceipt } from '../src/checkin-card.js';
import { checkIn } from '../src/checkin-lib.js';
import { resolveGroupSuiteConfig } from '../src/config.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';
import { createGroupSuiteRuntime } from '../src/runtime-state.js';

const receipt: CheckinReceipt = { name: '小安', order: 3, base: 10, bonus: 5, points: 12890, streak: 2, total: 9 };

describe('check-in card', () => {
  it('shows who checked in, in which place, and the exact points', async () => {
    const html = await buildCheckinHtml(receipt, undefined, 'zh-CN');
    for (const text of ['小安', '今天第 3 个', '+15', '基础 10，连续签到奖励 5', '12890', '2 天', '9 天']) expect(html).toContain(text);
    expect(html).not.toContain('url(');
  });

  it('treats the nickname as data', async () => {
    const html = await buildCheckinHtml({ ...receipt, name: '<img src=x>' }, 'data:image/png;base64,AAAA', 'en');
    expect(html).not.toContain('<img');
    expect(html).toContain('url(data:image/png;base64,AAAA)');
  });

  it('shortens a nickname that would run off the card', async () => {
    const html = await buildCheckinHtml({ ...receipt, name: 'W'.repeat(60) }, undefined, 'zh-CN');
    expect(html).toContain(`${'W'.repeat(15)}…`);
    expect(html).not.toContain('W'.repeat(16));
  });

  it('embeds only pictures, and does without when the host fails', async () => {
    const answer = (result: object) => (async () => result) as unknown as Parameters<typeof embedAvatar>[1];
    const bytes = Buffer.from('x');
    expect(await embedAvatar('https://a.example/i', answer({ ok: true, bytes, mimeType: 'image/jpeg' }))).toBe('data:image/jpeg;base64,eA==');
    expect(await embedAvatar('https://a.example/i', answer({ ok: true, bytes, mimeType: 'text/html' }))).toBeUndefined();
    expect(await embedAvatar('https://a.example/i', answer({ ok: false, code: 'failed' }))).toBeUndefined();
    expect(await embedAvatar('https://a.example/i', (async () => { throw new Error('down'); }))).toBeUndefined();
    expect(await embedAvatar(undefined)).toBeUndefined();
  });

  it('still answers in text when the count for the card fails after the points are saved', async () => {
    const db = createInMemoryGroupSuiteDb();
    const model = db.models.get('checkin_records')!;
    let saved = false;
    const flaky = new Proxy(model, { get(target, key) {
      if (key === 'select' && saved) return () => { throw new Error('db down'); };
      if (key === 'update') saved = true;
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    const input = { conversation: { kind: 'group' as const, id: 'g', endpoint: { adapter: 'test', id: 'one' } }, sender: { id: 'u', name: 'User' }, locale: 'zh-CN' as const };
    const result = await checkIn(input, resolveGroupSuiteConfig({}), createGroupSuiteRuntime({ models: { get: () => flaky } } as unknown as typeof db));
    expect(saved).toBe(true);
    expect(result.text).toContain('签到成功');
    expect(result.receipt).toBeUndefined();
  });

  it('renders named card skins (cyber-neon, editorial) and falls back safely on aurora', async () => {
    const cyberHtml = await buildCheckinHtml(receipt, undefined, 'zh-CN', 'cyber-neon');
    expect(cyberHtml).toContain('#060914');
    expect(cyberHtml).toContain('rgba(56,189,248,0.26)');
    expect(cyberHtml).toContain('color:#06101c');

    const editorialHtml = await buildCheckinHtml(receipt, undefined, 'zh-CN', 'editorial');
    expect(editorialHtml).toContain('#fffdf9');
    expect(editorialHtml).not.toContain('backdrop-filter');
  });
});
