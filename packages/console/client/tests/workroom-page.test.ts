import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeEngagementEvents, type EngagementEvent } from '../../../im/harness/src/index.js';
import { allNodes, createHookEnv, textOf, type ElementNode } from './hook-harness.js';

const nodeRequire = createRequire(import.meta.url);
const uiRequire = createRequire(nodeRequire.resolve('@zhin.js/ui/package.json'));
const { renderToStaticMarkup } = uiRequire('react-dom/server') as { renderToStaticMarkup(node: unknown): string };
const pageFile = resolve(dirname(fileURLToPath(import.meta.url)), '../client/workroom/WorkroomRunsPage.tsx');

/** What the Host serves today: the harness journal's own summary, events and board. */
function journalDetail() {
  const at = (seq: number, time: number, type: EngagementEvent['type'], data: Record<string, unknown>): EngagementEvent =>
    ({ engagementId: 'eng-1', seq, at: time, type, data });
  const events = [
    at(0, 1000, 'engagement_opened', { entry: 'root', principal: 'u-1', venue: { kind: 'group', id: 'room-1' } }),
    at(1, 1000, 'mail_admitted', { mailId: 'm-1', kind: 'human', from: 'human:u-1', to: 'root' }),
    at(2, 1200, 'mail_admitted', { mailId: 'm-2', kind: 'ask', from: 'root', to: 'reviewer', causationId: 'm-1' }),
    at(3, 1300, 'budget_charged', { mailId: 'm-2', usage: { tokens: 42 } }),
    at(4, 1400, 'board_written', { actor: 'reviewer', key: 'plan', kind: 'note', content: 'ship it', version: 1 }),
    at(5, 3500, 'engagement_closed', { status: 'escalated', reason: 'pair limit' }),
  ];
  const summary = summarizeEngagementEvents('eng-1', events);
  return { summary, events, board: summary.boardEntries };
}

/** The shape `@zhin.js/console` declares. */
function protocolDetail() {
  return {
    summary: {
      engagementId: 'eng-1', venue: 'dev-room', status: 'completed', startedAt: 1000, endedAt: 2000, eventCount: 1,
      hops: 3, turns: 2, tokensUsed: 42, wallClockMs: 1000, participants: ['root', 'reviewer'], stopReason: 'done',
    },
    events: [{ kind: 'mail.sent', envelope: { from: { kind: 'agent', name: 'root' }, to: { kind: 'agent', name: 'reviewer' }, kind: 'ask' } }],
    board: [{ key: 'plan', value: { step: 1 }, version: 1, updatedBy: { kind: 'agent', name: 'root' }, updatedAt: 1500 },
      { key: 'cleared', value: null, version: 2, updatedBy: { kind: 'agent', name: 'root' }, updatedAt: 1600 }],
  };
}

async function openPage(detail: { summary: unknown }) {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const { type } = JSON.parse(String(init?.body)) as { type: string };
    const data = type === 'agent.engagements.list' ? { engagements: [detail.summary] }
      : type === 'agent.engagements.get' ? detail
        : { venues: [] };
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const env = createHookEnv();
  const page = env.load(pageFile);
  env.mount(() => page.default!());
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((done) => setTimeout(done, 0));
      await env.settle();
    }
  };
  await settle();
  const click = async (text: string) => {
    const button = allNodes(env.tree()).find((node: ElementNode) => node.type === 'button' && textOf(node).includes(text));
    if (!button) throw new Error(`no button: ${text}`);
    (button.props!.onClick as () => void)();
    await settle();
  };
  // Real React rendering: an object used as a child throws here, as it does in the browser.
  return { click, html: () => renderToStaticMarkup(env.tree()), unmount: env.unmount };
}

describe('WorkroomRunsPage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('renders the journal summary the Host serves, in the list and in every detail tab', async () => {
    const page = await openPage(journalDetail());
    const list = page.html();
    expect(list).toContain('venue: group:room-1 · 2 hops · — turns · 42 tokens · 2500ms');
    expect(list).toContain('participants: root, reviewer');

    await page.click('eng-1');
    const graph = page.html();
    expect(graph).toContain('Venue: group:room-1');
    expect(graph).toContain('终止原因: pair limit');
    expect(graph).toContain('mail_admitted');
    expect(graph).not.toContain('[object Object]');

    await page.click('共享黑板 (1)');
    const board = page.html();
    expect(board).toContain('ship it');
    expect(board).toContain('v1 · reviewer');

    await page.click('事件流 (6)');
    expect(page.html()).toContain('engagement_closed');
    page.unmount();
  });

  it('renders the summary once the Host adds participants next to the journal fields', async () => {
    const detail = journalDetail();
    const page = await openPage({ ...detail, summary: { ...detail.summary, participants: detail.summary.actors } });
    await page.click('eng-1');
    expect(page.html()).toContain('participants: root, reviewer');
    page.unmount();
  });

  it('still renders the declared protocol shape', async () => {
    const page = await openPage(protocolDetail());
    expect(page.html()).toContain('venue: dev-room · 3 hops · 2 turns · 42 tokens · 1000ms');
    await page.click('eng-1');
    expect(page.html()).toContain('agent:root -&gt; agent:reviewer [ask]');
    expect(page.html()).toContain('终止原因: done');
    await page.click('共享黑板 (2)');
    expect(page.html()).toContain('v1 · agent:root');
    expect(page.html()).toContain('>null</pre>');
    page.unmount();
  });

  it('renders a detail without events or board', async () => {
    const page = await openPage({ summary: { engagementId: 'eng-1', status: 'open' } });
    await page.click('eng-1');
    expect(page.html()).toContain('共享黑板 (0)');
    page.unmount();
  });
});
