import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAiCommand } from '../src/commands/ai.js';
import { createUsageCommand } from '../src/commands/usage.js';
import { createTraceCommand } from '../src/commands/trace.js';
import { createAgentCommand } from '../src/commands/agent.js';

const CLI_ENTRY = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const CLI_CWD = fileURLToPath(new URL('..', import.meta.url));

function runCli(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--conditions=development', '--import', 'tsx', CLI_ENTRY, ...args],
      { encoding: 'utf8', timeout: 60_000, cwd: CLI_CWD },
      (error, stdout, stderr) => {
        const status = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
        resolve({ status, stdout, stderr });
      },
    );
  });
}

describe.concurrent('CLI consolidation (zhin setup & zhin ai)', () => {
  it('factory functions create independent Command instances', () => {
    expect(createUsageCommand()).not.toBe(createUsageCommand());
    expect(createTraceCommand()).not.toBe(createTraceCommand());
    expect(createAgentCommand()).not.toBe(createAgentCommand());

    const ai = createAiCommand();
    const names = ai.commands.map(c => c.name());
    expect(names).toEqual(expect.arrayContaining(['account', 'purposes', 'usage', 'trace', 'agent']));
  });

  it('hides onboard, usage, trace, and agent from top-level zhin --help while showing setup and ai', async () => {
    const result = await runCli(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/\n\s+setup\b/);
    expect(result.stdout).toMatch(/\n\s+ai\b/);
    expect(result.stdout).not.toMatch(/\n\s+onboard\b/);
    expect(result.stdout).not.toMatch(/\n\s+usage\b/);
    expect(result.stdout).not.toMatch(/\n\s+trace\b/);
    expect(result.stdout).not.toMatch(/\n\s+agent\b/);
  }, 60_000);

  it('exposes usage, trace, and agent under zhin ai', async () => {
    const [aiHelp, usageHelp, traceHelp, agentHelp] = await Promise.all([
      runCli(['ai', '--help']),
      runCli(['ai', 'usage', '--help']),
      runCli(['ai', 'trace', '--help']),
      runCli(['ai', 'agent', '--help']),
    ]);
    expect(aiHelp.status).toBe(0);
    expect(aiHelp.stdout).toMatch(/\n\s+account\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+purposes\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+usage\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+trace\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+agent\b/);

    expect(usageHelp.status).toBe(0);
    expect(usageHelp.stdout).toContain('report');

    expect(traceHelp.status).toBe(0);
    expect(traceHelp.stdout).toContain('--sessions');

    expect(agentHelp.status).toBe(0);
    expect(agentHelp.stdout).toContain('info');
  }, 60_000);

  it('preserves hidden top-level compatibility aliases (onboard, usage, trace, agent)', async () => {
    const cases = [
      ['onboard', '--flow'],
      ['usage', 'report'],
      ['trace', '--sessions'],
      ['agent', 'info'],
    ] as const;
    const results = await Promise.all(cases.map(([cmd]) => runCli([cmd, '--help'])));
    cases.forEach(([cmd, expected], idx) => {
      const res = results[idx]!;
      expect(res.status, `zhin ${cmd} --help`).toBe(0);
      expect(res.stdout, `zhin ${cmd} --help`).toContain(expected);
    });
  }, 60_000);
});
