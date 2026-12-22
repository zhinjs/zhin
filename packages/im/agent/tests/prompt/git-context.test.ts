import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { clearGitStatusCache, getGitStatusLine, GIT_STATUS_MISS_TTL_MS, GIT_STATUS_TTL_MS } from '../../src/prompt/git-context.js';

const tmpDirs: string[] = [];

function mkTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-git-ctx-'));
  tmpDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

afterAll(() => {
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

describe('getGitStatusLine', () => {
  beforeEach(() => clearGitStatusCache());
  afterEach(() => vi.restoreAllMocks());

  it('非 git 仓库返回 null', async () => {
    const dir = mkTmp();
    expect(await getGitStatusLine(dir)).toBeNull();
  });

  it('干净仓库返回分支 + clean', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
    git(dir, ['add', '.']);
    git(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'init']);

    const line = await getGitStatusLine(dir);
    expect(line).toBe('Git: main | clean');
  });

  it('按状态聚合计数，不列文件名', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'world');
    git(dir, ['add', '.']);
    git(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'init']);

    // 2 个修改 + 1 个未跟踪
    fs.writeFileSync(path.join(dir, 'a.txt'), 'changed');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'changed');
    fs.writeFileSync(path.join(dir, 'c.txt'), 'new');

    const line = await getGitStatusLine(dir);
    expect(line).toBe('Git: main | 2M 1?');
    expect(line).not.toContain('a.txt');
  });

  it('.git 目录内部（非工作树）返回 null', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    expect(await getGitStatusLine(path.join(dir, '.git'))).toBeNull();
  });

  it('TTL 内复用同一结果，并发调用共享一次读取', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    // 冻结时钟，避免慢机器上第一次 git status 超过 TTL
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const first = getGitStatusLine(dir);
    const concurrent = getGitStatusLine(dir);
    expect(concurrent).toBe(first);
    expect(await first).toBe('Git: main | clean');

    fs.writeFileSync(path.join(dir, 'new.txt'), 'new');
    // TTL 内仍是缓存值
    expect(await getGitStatusLine(dir)).toBe('Git: main | clean');
  });

  it('不是 git 仓库时用更长的 TTL，过期后能发现新建的仓库', async () => {
    const dir = mkTmp();
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    expect(await getGitStatusLine(dir)).toBeNull();
    git(dir, ['init', '-b', 'main']);
    now.mockReturnValue(start + GIT_STATUS_TTL_MS);
    expect(await getGitStatusLine(dir)).toBeNull();
    now.mockReturnValue(start + GIT_STATUS_MISS_TTL_MS);
    expect(await getGitStatusLine(dir)).toBe('Git: main | clean');
  });

  it('TTL 过期后读取当前仓库快照', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    expect(await getGitStatusLine(dir)).toBe('Git: main | clean');

    fs.writeFileSync(path.join(dir, 'new.txt'), 'new');
    now.mockReturnValue(start + GIT_STATUS_TTL_MS - 1);
    expect(await getGitStatusLine(dir)).toBe('Git: main | clean');
    now.mockReturnValue(start + GIT_STATUS_TTL_MS);
    expect(await getGitStatusLine(dir)).toBe('Git: main | 1?');
  });

  it('不同 cwd 各自缓存', async () => {
    const a = mkTmp();
    const b = mkTmp();
    git(a, ['init', '-b', 'main']);
    expect(await getGitStatusLine(a)).toBe('Git: main | clean');
    expect(await getGitStatusLine(b)).toBeNull();
  });

  it('单行且不超过 256 字符', async () => {
    const dir = mkTmp();
    git(dir, ['init', '-b', 'main']);
    for (let i = 0; i < 50; i++) {
      fs.writeFileSync(path.join(dir, `file-${i}.txt`), 'x');
    }
    const line = await getGitStatusLine(dir);
    expect(line).not.toBeNull();
    expect(line).not.toContain('\n');
    expect(line!.length).toBeLessThanOrEqual(256);
  });
});
