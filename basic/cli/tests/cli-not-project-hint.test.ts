/**
 * Outside a project, the Host commands (`zhin send` / `schedule` / `chat-roles` / `watch`), `zhin
 * enable` / `disable` and `zhin uninstall` say what to do next, as `zhin start` / `zhin doctor` do
 * (`requireProjectRoot`), and still exit 1.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireHostHttpConfig } from '../src/utils/host-http.js';
import { runPluginEnablement } from '../src/commands/enable.js';
import { uninstallCommand } from '../src/commands/uninstall.js';
import { CREATE_PROJECT_COMMAND } from '../src/utils/project-root.js';

class Exit extends Error {
  constructor(readonly code: number | string | null | undefined) { super(`exit ${code}`); }
}

describe('CLI commands outside a Zhin project', () => {
  let tmp: string;
  let prevCwd: string;
  beforeEach(() => {
    prevCwd = process.cwd();
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-not-project-')));
    vi.spyOn(process, 'exit').mockImplementation(((code?: number | string | null) => { throw new Exit(code); }) as never);
  });
  afterEach(() => {
    process.chdir(prevCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('Host commands: name the next step and exit 1', async () => {
    const messages: string[] = [];
    await expect(requireHostHttpConfig({}, message => messages.push(message), tmp)).rejects.toMatchObject({ code: 1 });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('不是 Zhin 项目');
    expect(messages[0]).toContain(CREATE_PROJECT_COMMAND);
    expect(messages[0]).toContain('cd 到项目根目录');
  });

  it('Host commands from a project sub-directory: name the project root', async () => {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'bot' }));
    fs.writeFileSync(path.join(tmp, 'zhin.config.yml'), 'plugins: {}\n');
    const sub = path.join(tmp, 'src');
    fs.mkdirSync(sub);
    const messages: string[] = [];
    await expect(requireHostHttpConfig({}, message => messages.push(message), sub)).rejects.toMatchObject({ code: 1 });
    expect(messages[0]).toContain(`项目根在 ${tmp}`);
  });

  it('zhin enable / disable: name the next step and return 1', async () => {
    const errors: string[] = [];
    const log = { success: () => undefined, info: () => undefined, error: (message: string) => { errors.push(message); } };
    expect(await runPluginEnablement('foo', true, { cwd: tmp, log })).toBe(1);
    expect(await runPluginEnablement('foo', false, { cwd: tmp, log })).toBe(1);
    expect(errors).toHaveLength(2);
    for (const message of errors) {
      expect(message).toContain('不是 Zhin 项目');
      expect(message).toContain(CREATE_PROJECT_COMMAND);
    }
  });

  it('zhin uninstall: names the next step and exits 1', async () => {
    const stderr: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { stderr.push(args.join(' ')); });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => { stderr.push(String(chunk)); return true; });
    process.chdir(tmp);
    await expect(uninstallCommand.parseAsync(['node', 'uninstall', 'foo'])).rejects.toMatchObject({ code: 1 });
    const text = stderr.join('');
    expect(text).toContain('不是 Zhin 项目');
    expect(text).toContain(CREATE_PROJECT_COMMAND);
  });
});
