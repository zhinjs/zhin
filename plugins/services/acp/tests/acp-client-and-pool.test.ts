import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { resolveAcpConfig } from '../src/config.js';
import { AcpSessionPool } from '../src/session-pool.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MOCK_AGENT_SCRIPT = join(__dirname, 'fixtures', 'mock-acp-agent.mjs');

describe('@zhin.js/acp client & session pool (Mock ACP stdio server)', () => {
  let rootDir: string;
  let projectDir: string;
  let pool: AcpSessionPool;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'zhin-acp-pool-'));
    projectDir = join(rootDir, 'demo-repo');
    await mkdir(projectDir);

    const config = resolveAcpConfig({
      allowedRoots: [rootDir],
      maxSessions: 2,
      idleTimeoutMs: 60_000,
      promptTimeoutMs: 15_000,
      agents: {
        mock: {
          displayName: 'Mock Coder',
          command: process.execPath,
          args: [MOCK_AGENT_SCRIPT],
          defaultCwd: projectDir,
          env: { ACP_EXPLICIT_VAR: 'allowed-value' },
        },
      },
    });
    pool = new AcpSessionPool(config);
  });

  afterEach(async () => {
    await pool.dispose();
    await rm(rootDir, { recursive: true, force: true });
  });

  it('runs initialize -> session/new -> session/prompt, streams tool calls, and reuses sessions', async () => {
    const first = await pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'hello world',
    });
    expect(first.ref).toBe(1);
    expect(first.sessionId).toBe('mock-1');
    expect(first.reused).toBe(false);
    expect(first.stopReason).toBe('end_turn');
    expect(first.text).toBe('echo(mock-sess-1): hello world');
    expect(first.toolCalls).toEqual([
      { toolCallId: 'tc-1', title: 'Read package.json', kind: 'read', status: 'completed' },
    ]);

    const second = await pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'follow up',
    });
    expect(second.reused).toBe(true);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.text).toBe('echo(mock-sess-1): follow up');

    const fresh = await pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'brand new',
      newSession: true,
    });
    expect(fresh.reused).toBe(false);
    expect(fresh.sessionId).not.toBe(first.sessionId);
    expect(pool.listSessions()).toHaveLength(2);
  });

  it('isolates host secrets while passing explicitly configured agent env vars', async () => {
    const prev = process.env.ZHIN_HOST_SECRET;
    process.env.ZHIN_HOST_SECRET = 'do-not-leak';
    try {
      const res = await pool.send({
        conversationKey: 'sandbox:bot:private:u1',
        prompt: 'check-env',
      });
      const parsed = JSON.parse(res.text) as { leakedSecret: string | null; allowedVar: string | null };
      expect(parsed.leakedSecret).toBeNull();
      expect(parsed.allowedVar).toBe('allowed-value');
    } finally {
      if (prev === undefined) delete process.env.ZHIN_HOST_SECRET;
      else process.env.ZHIN_HOST_SECRET = prev;
    }
  });

  it('bridges session/request_permission when handler approves and fails closed without handler', async () => {
    const denied = await pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'need-permission',
    });
    expect(denied.text).toBe('denied:cancelled');

    const approved = await pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'need-permission',
      onPermission: async (req) => {
        expect(req.toolCall?.title).toBe('Run pnpm test');
        return { outcome: 'selected', optionId: req.options[0].optionId };
      },
    });
    expect(approved.text).toBe('approved:allow-once');
  });

  it('supports concurrent session/cancel and close/all', async () => {
    const slowPromise = pool.send({
      conversationKey: 'sandbox:bot:private:u1',
      prompt: 'slow-turn',
    });

    // Wait briefly until session is registered and running
    await new Promise((resolve) => setTimeout(resolve, 150));
    const cancelled = pool.cancel(undefined, 'sandbox:bot:private:u1');
    expect(cancelled).toBeDefined();

    const result = await slowPromise;
    expect(result.stopReason).toBe('cancelled');

    const closed = await pool.close('all');
    expect(closed).toHaveLength(1);
    expect(pool.listSessions()).toHaveLength(0);
  });
});
