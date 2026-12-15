import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileTail } from '../../src/utils/gateway.js';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFile(name: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'zhin-read-tail-'));
  dirs.push(dir);
  const file = join(dir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('readFileTail', () => {
  it('returns [] for missing, empty, or non-positive line counts', () => {
    expect(readFileTail(join(tmpdir(), 'zhin-nonexistent-tail.log'), 10)).toEqual([]);
    const empty = tempFile('empty.log', '');
    expect(readFileTail(empty, 10)).toEqual([]);
    const file = tempFile('small.log', 'a\nb\nc\n');
    expect(readFileTail(file, 0)).toEqual([]);
    expect(readFileTail(file, -5)).toEqual([]);
  });

  it('returns the trailing lines of a normal file with or without trailing newline', () => {
    const withNewline = tempFile('with-nl.log', 'line-1\nline-2\nline-3\nline-4\n');
    expect(readFileTail(withNewline, 2)).toEqual(['line-3', 'line-4']);
    expect(readFileTail(withNewline, 10)).toEqual(['line-1', 'line-2', 'line-3', 'line-4']);

    const withoutNewline = tempFile('no-nl.log', 'line-1\nline-2\nline-3');
    expect(readFileTail(withoutNewline, 2)).toEqual(['line-2', 'line-3']);
  });

  it('reads only the trailing 4 MiB window for files larger than 4 MiB and preserves UTF-8 lines', () => {
    // 5 MiB of filler lines followed by distinct UTF-8 tail lines.
    const fillerLine = `${'x'.repeat(1023)}\n`;
    const filler = fillerLine.repeat(5 * 1024);
    const tail = '中文日志-alpha\n中文日志-beta\n中文日志-gamma\n';
    const large = tempFile('large.log', `${filler}${tail}`);

    expect(readFileTail(large, 3)).toEqual(['中文日志-alpha', '中文日志-beta', '中文日志-gamma']);
  });
});
