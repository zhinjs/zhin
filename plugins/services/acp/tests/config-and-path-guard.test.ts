import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { buildSafeChildEnv, resolveAcpConfig } from '../src/config.js';
import { AcpPathGuardError, isFilesystemRoot, resolveSafeCwd } from '../src/path-guard.js';
import { parseShortAcpArgs } from '../src/runtime.js';

describe('@zhin.js/acp config & path-guard', () => {
  let sandboxDir: string;

  beforeEach(async () => {
    sandboxDir = await mkdtemp(join(tmpdir(), 'zhin-acp-test-'));
  });

  afterEach(async () => {
    await rm(sandboxDir, { recursive: true, force: true });
  });

  it('auto-selects defaultAgent when only one agent is configured', () => {
    const cfg = resolveAcpConfig({
      allowedRoots: [sandboxDir],
      agents: {
        claude: { command: 'claude-code-acp', displayName: 'Claude Code' },
      },
    });
    expect(cfg.defaultAgent).toBe('claude');
    expect(cfg.agents.claude.displayName).toBe('Claude Code');
  });

  it('excludes host secrets from child env unless explicitly allowlisted', () => {
    const childEnv = buildSafeChildEnv(
      { CUSTOM_API_KEY: 'explicit-ok' },
      {
        PATH: '/usr/bin',
        HOME: '/tmp/home',
        ZHIN_CONSOLE_TOKEN: 'secret-token',
        DATABASE_URL: 'postgres://secret',
      },
    );
    expect(childEnv.PATH).toBe('/usr/bin');
    expect(childEnv.HOME).toBe('/tmp/home');
    expect(childEnv.CUSTOM_API_KEY).toBe('explicit-ok');
    expect(childEnv.ZHIN_CONSOLE_TOKEN).toBeUndefined();
    expect(childEnv.DATABASE_URL).toBeUndefined();
  });

  it('rejects empty allowedRoots and filesystem root', async () => {
    await expect(resolveSafeCwd(sandboxDir, [])).rejects.toThrow(AcpPathGuardError);
    const fsRoot = parse(sandboxDir).root;
    expect(isFilesystemRoot(fsRoot)).toBe(true);
    await expect(resolveSafeCwd(sandboxDir, [fsRoot])).rejects.toMatchObject({
      code: 'ROOT_FORBIDDEN',
    });
  });

  it('resolves valid absolute path and short project name under allowedRoots', async () => {
    const projectDir = join(sandboxDir, 'zhin');
    await mkdir(projectDir);

    const byAbs = await resolveSafeCwd(projectDir, [sandboxDir]);
    const byShortName = await resolveSafeCwd('zhin', [sandboxDir]);
    expect(byAbs).toBe(byShortName);
  });

  it('blocks symlink escape and outside directories', async () => {
    const allowed = join(sandboxDir, 'allowed');
    const outside = join(sandboxDir, 'outside');
    await mkdir(allowed);
    await mkdir(outside);
    const escapeLink = join(allowed, 'escape');
    await symlink(outside, escapeLink);

    await expect(resolveSafeCwd(outside, [allowed])).rejects.toMatchObject({
      code: 'OUTSIDE_ALLOWED_ROOTS',
    });
    await expect(resolveSafeCwd(escapeLink, [allowed])).rejects.toMatchObject({
      code: 'OUTSIDE_ALLOWED_ROOTS',
    });
  });

  it('parses short flags for acp <prompt...>', () => {
    expect(parseShortAcpArgs(['-a', 'codex', '-d', 'zhin', '-n', '修一下', '单测'])).toEqual({
      agentId: 'codex',
      cwd: 'zhin',
      newSession: true,
      prompt: '修一下 单测',
    });
    expect(parseShortAcpArgs(['直接跑测试'])).toEqual({
      newSession: false,
      prompt: '直接跑测试',
    });
  });
});
