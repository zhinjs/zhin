import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAiCommand } from '../src/commands/ai.js';
import { createUsageCommand } from '../src/commands/usage.js';
import { createTraceCommand } from '../src/commands/trace.js';
import { createAgentCommand } from '../src/commands/agent.js';

const CLI_ENTRY = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const CLI_CWD = fileURLToPath(new URL('..', import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['--conditions=development', '--import', 'tsx', CLI_ENTRY, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    cwd: CLI_CWD,
  });
}

describe('CLI consolidation (zhin setup & zhin ai)', () => {
  it('factory functions create independent Command instances', () => {
    expect(createUsageCommand()).not.toBe(createUsageCommand());
    expect(createTraceCommand()).not.toBe(createTraceCommand());
    expect(createAgentCommand()).not.toBe(createAgentCommand());

    const ai = createAiCommand();
    const names = ai.commands.map(c => c.name());
    expect(names).toEqual(expect.arrayContaining(['account', 'purposes', 'usage', 'trace', 'agent']));
  });

  it('hides onboard, usage, trace, and agent from top-level zhin --help while showing setup and ai', () => {
    const result = runCli(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/\n\s+setup\b/);
    expect(result.stdout).toMatch(/\n\s+ai\b/);
    expect(result.stdout).not.toMatch(/\n\s+onboard\b/);
    expect(result.stdout).not.toMatch(/\n\s+usage\b/);
    expect(result.stdout).not.toMatch(/\n\s+trace\b/);
    expect(result.stdout).not.toMatch(/\n\s+agent\b/);
  }, 60_000);

  it('exposes usage, trace, and agent under zhin ai', () => {
    const aiHelp = runCli(['ai', '--help']);
    expect(aiHelp.status).toBe(0);
    expect(aiHelp.stdout).toMatch(/\n\s+account\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+purposes\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+usage\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+trace\b/);
    expect(aiHelp.stdout).toMatch(/\n\s+agent\b/);

    const usageHelp = runCli(['ai', 'usage', '--help']);
    expect(usageHelp.status).toBe(0);
    expect(usageHelp.stdout).toContain('report');

    const traceHelp = runCli(['ai', 'trace', '--help']);
    expect(traceHelp.status).toBe(0);
    expect(traceHelp.stdout).toContain('--sessions');

    const agentHelp = runCli(['ai', 'agent', '--help']);
    expect(agentHelp.status).toBe(0);
    expect(agentHelp.stdout).toContain('info');
  }, 60_000);

  it('preserves hidden top-level compatibility aliases (onboard, usage, trace, agent)', () => {
    for (const [cmd, expected] of [
      ['onboard', '--flow'],
      ['usage', 'report'],
      ['trace', '--sessions'],
      ['agent', 'info'],
    ] as const) {
      const res = runCli([cmd, '--help']);
      expect(res.status, `zhin ${cmd} --help`).toBe(0);
      expect(res.stdout, `zhin ${cmd} --help`).toContain(expected);
    }
  }, 60_000);
});
