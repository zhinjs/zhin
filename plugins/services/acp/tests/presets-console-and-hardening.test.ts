import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACP_AGENT_PRESETS, getAcpPreset, probeAllPresets, probeBinaryOnPath } from '../src/presets.js';
import { resolveAcpConfig } from '../src/config.js';
import { resolveSafeCwd } from '../src/path-guard.js';
import { formatPermissionQuestion } from '../src/permission-bridge.js';
import { parseShortAcpArgs } from '../src/runtime.js';
import { AcpSessionPool } from '../src/session-pool.js';
import { buildAcpConsoleSnapshot, createAcpConsoleRpc } from '../src/console.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MOCK_AGENT_SCRIPT = join(__dirname, 'fixtures', 'mock-acp-agent.mjs');

describe('@zhin.js/acp presets, console snapshot & security hardening', () => {
  let rootDir: string;
  let repoA: string;
  let repoB: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'zhin-acp-hardening-'));
    repoA = join(rootDir, 'repo-a');
    repoB = join(rootDir, 'repo-b');
    await mkdir(repoA);
    await mkdir(repoB);
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it('provides presets for all mainstream IDE/CLI coding agents and expands preset in config', async () => {
    const ids = ACP_AGENT_PRESETS.map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining(['claude', 'codex', 'cursor', 'antigravity', 'deepseek', 'grok', 'opencode', 'gemini']),
    );
    expect(getAcpPreset('claude')?.command).toBe('claude-code-acp');

    const cfg = resolveAcpConfig({
      allowedRoots: [rootDir],
      agents: {
        claude: { preset: 'claude' },
        cursor: { preset: 'cursor', command: 'agent', args: ['acp'] },
      },
    });
    expect(cfg.agents.claude.command).toBe('claude-code-acp');
    expect(cfg.agents.claude.displayName).toBe('Claude Code');
    expect(cfg.agents.cursor.command).toBe('agent');

    expect(await probeBinaryOnPath(process.execPath)).toBe(process.execPath);
    expect(await probeBinaryOnPath('definitely-not-a-real-zhin-binary-xyz')).toBeUndefined();

    const probed = await probeAllPresets();
    expect(probed).toHaveLength(ACP_AGENT_PRESETS.length);
  });

  it('redacts secret keys and tokens in permission prompts', () => {
    const question = formatPermissionQuestion('Claude Code', {
      sessionId: 's1',
      toolCall: {
        toolCallId: 'tc1',
        title: 'Run curl with Bearer sk-ant-secret1234567890abcdef',
        rawInput: {
          apiKey: 'super-secret-value',
          token: 'ghp_1234567890abcdef1234567890abcdef1234',
          command: 'pnpm test',
        },
      },
      options: [{ optionId: 'allow', name: '允许' }],
    });
    expect(question).not.toContain('super-secret-value');
    expect(question).not.toContain('sk-ant-secret1234567890abcdef');
    expect(question).toContain('[redacted]');
    expect(question).toContain('pnpm test');
  });

  it('rejects relative allowedRoots and allows ..cache subdirectory inside allowedRoots', async () => {
    await expect(resolveSafeCwd(repoA, ['.'])).rejects.toMatchObject({
      code: 'RELATIVE_ROOT_FORBIDDEN',
    });

    const dotdotDir = join(rootDir, '..cache');
    await mkdir(dotdotDir);
    const resolved = await resolveSafeCwd(dotdotDir, [rootDir]);
    expect(resolved.endsWith('..cache')).toBe(true);
  });

  it('parseShortAcpArgs only parses leading flags and preserves flags inside prompt text', () => {
    expect(parseShortAcpArgs(['git', 'commit', '-a', '-m', 'fix'])).toEqual({
      newSession: false,
      prompt: 'git commit -a -m fix',
    });
    expect(parseShortAcpArgs(['-a', 'codex', '--', 'ls', '-d', '/tmp'])).toEqual({
      agentId: 'codex',
      newSession: false,
      prompt: 'ls -d /tmp',
    });
    expect(() => parseShortAcpArgs(['-a'])).toThrow(/缺少协作者/);
  });

  it('handles missing binary ENOENT cleanly without crashing and enforces binding.cwd priority', async () => {
    const pool = new AcpSessionPool(resolveAcpConfig({
      allowedRoots: [rootDir],
      maxSessions: 2,
      agents: {
        broken: { command: 'non-existent-acp-binary-zhin-test', defaultCwd: repoA },
        mock: { command: process.execPath, args: [MOCK_AGENT_SCRIPT], defaultCwd: repoA },
      },
    }));

    try {
      await expect(pool.send({
        conversationKey: 'conv-1',
        agentId: 'broken',
        prompt: 'hi',
      })).rejects.toThrow();

      // bindConversation to repoB should override agent.defaultCwd (repoA)
      await pool.bindConversation('conv-1', 'mock', repoB);
      const res = await pool.send({
        conversationKey: 'conv-1',
        prompt: 'check cwd',
      });
      expect(res.cwd).toContain('repo-b');

      // Cross-conversation isolation: conv-2 cannot cancel conv-1's #1
      expect(pool.cancel('#1', 'conv-2')).toBeUndefined();

      // Console snapshot reflects configured agents, active sessions, and presets
      const snap = await buildAcpConsoleSnapshot(pool);
      expect(snap.configuredAgentCount).toBe(2);
      expect(snap.activeSessionCount).toBe(1);
      expect(snap.presets.length).toBe(ACP_AGENT_PRESETS.length);

      // Console RPC validates kebab-case names and supports cross-conversation follow-up without hijacking IM owner
      const rpc = createAcpConsoleRpc(pool);
      const methodNames = rpc.methods instanceof Map ? [...rpc.methods.keys()] : Object.keys(rpc.methods);
      expect(methodNames).toEqual(
        expect.arrayContaining(['status', 'send-prompt', 'cancel-session', 'close-session', 'close-all', 'reap-idle']),
      );
      const sendPromptMethod = rpc.methods instanceof Map
        ? rpc.methods.get('send-prompt')
        : (rpc.methods as Record<string, { handler: (...args: unknown[]) => Promise<unknown> }>)['send-prompt'];
      const followUp = await sendPromptMethod!.handler(
        { sessionRef: `#${res.ref}`, prompt: 'console follow-up' },
        { runtime: {} } as never,
      ) as { reply: string; sessionId: string };
      expect(followUp.sessionId).toBe(res.sessionId);
      expect(followUp.reply).toContain('console follow-up');
      expect(pool.listSessions()[0]?.conversationKey).toBe('conv-1');
    } finally {
      await pool.dispose();
    }
  });

  it('deduplicates concurrent same-conversation spawns and terminates desynchronized timed-out sessions', async () => {
    const pool = new AcpSessionPool(resolveAcpConfig({
      allowedRoots: [rootDir],
      maxSessions: 1,
      promptTimeoutMs: 5000,
      agents: {
        mock: { command: process.execPath, args: [MOCK_AGENT_SCRIPT], defaultCwd: repoA },
      },
    }));

    try {
      const [r1, r2] = await Promise.all([
        pool.send({ conversationKey: 'conv-dedup', prompt: 'first' }),
        pool.send({ conversationKey: 'conv-dedup', prompt: 'second' }),
      ]);
      expect(r1.sessionId).toBe(r2.sessionId);
      expect(pool.listSessions()).toHaveLength(1);

      // Aborted prompt terminates the desynchronized session cleanly
      const ac = new AbortController();
      const slow = pool.send({
        conversationKey: 'conv-dedup',
        prompt: 'slow-turn',
        signal: ac.signal,
      });
      setTimeout(() => ac.abort(), 80);
      await expect(slow).rejects.toThrow(/aborted/i);
      expect(pool.listSessions()).toHaveLength(0);
    } finally {
      await pool.dispose();
    }
  });
});
