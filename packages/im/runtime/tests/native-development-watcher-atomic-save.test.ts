import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NativeDevelopmentModuleRuntime } from '../src/native-development-runtime.js';

// Real file system events: Node's recursive fs.watch on Linux lost a file once
// it had been replaced by rename, so every later save of it went unreported.
// Several real event round trips per case: allow more than the 10s default.
describe('source watcher after atomic saves', { timeout: 30_000 }, () => {
  let root: string;
  let runtime: NativeDevelopmentModuleRuntime;
  let dispose: () => void;
  const changed = new Set<string>();

  const expectReported = async (source: string, edit: () => void) => {
    changed.clear();
    edit();
    await vi.waitFor(() => expect(changed.has(source)).toBe(true), { timeout: 3000, interval: 20 });
  };
  // Write a temp file next to the source and rename it over it, like `sed -i` or vim.
  const atomicSave = (source: string, content: string) => {
    const temp = `${source}.zhin-tmp`;
    writeFileSync(temp, content);
    renameSync(temp, source);
  };

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'zhin-watcher-atomic-')));
    mkdirSync(join(root, 'commands', 'hello'), { recursive: true });
    writeFileSync(join(root, 'commands', 'hello', 'index.ts'), 'export default 0;\n');
    runtime = new NativeDevelopmentModuleRuntime({ projectRoot: root, watch: true });
    changed.clear();
    dispose = runtime.watch((source) => changed.add(source));
    // Let the native handles settle before the first edit.
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  afterEach(async () => {
    dispose();
    await runtime.close();
    // Windows may release the watch handles a moment after close.
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 });
  });

  it('keeps reporting a nested file after it was replaced by rename', async () => {
    const source = join(root, 'commands', 'hello', 'index.ts');
    for (let round = 1; round <= 3; round += 1) {
      await expectReported(source, () => atomicSave(source, `export default ${round};\n`));
    }
    await expectReported(source, () => appendFileSync(source, '// in place\n'));
    await expectReported(source, () => writeFileSync(source, 'export default 4;\n'));
  });

  it('reports files in a directory created after watching started', async () => {
    const directory = join(root, 'commands', 'bye');
    const source = join(directory, 'index.ts');
    await expectReported(source, () => {
      mkdirSync(directory);
      writeFileSync(source, 'export default 0;\n');
    });
    await expectReported(source, () => atomicSave(source, 'export default 1;\n'));
    await expectReported(source, () => appendFileSync(source, '// in place\n'));
  });

  it('keeps watching a directory that was removed and created again', async () => {
    const directory = join(root, 'commands', 'hello');
    const source = join(directory, 'index.ts');
    rmSync(directory, { recursive: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expectReported(source, () => {
      mkdirSync(directory);
      writeFileSync(source, 'export default 1;\n');
    });
    await expectReported(source, () => appendFileSync(source, '// in place\n'));
  });

  it('watches a directory that was removed and created again right away', async () => {
    const directory = join(root, 'commands', 'hello');
    const source = join(directory, 'index.ts');
    await expectReported(source, () => {
      rmSync(directory, { recursive: true });
      mkdirSync(directory);
      writeFileSync(source, 'export default 1;\n');
    });
    // Let the removal and creation events arrive before editing the new directory.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expectReported(source, () => appendFileSync(source, '// in place\n'));
    await expectReported(source, () => atomicSave(source, 'export default 2;\n'));
  });

  it('does not report a whole directory when a child of the same name is removed', async () => {
    const directory = join(root, 'commands', 'hello');
    const source = join(directory, 'index.ts');
    mkdirSync(join(directory, 'hello'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    changed.clear();
    rmSync(join(directory, 'hello'), { recursive: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changed.has(source)).toBe(false);
    await expectReported(source, () => appendFileSync(source, '// in place\n'));
  });
});
