/**
 * Git 状态单行摘要（注入当前 Turn context，保持 system 前缀稳定）。
 *
 * 设计约束：越短越好——只给分支 + 按状态聚合计数，不列文件清单；
 * agent 需要细节可用 exec 工具自行跑 git。
 *
 * 开销：每回合都会调用。只跑一次 `git status --short --branch`（非工作树时 git 以非零码退出，
 * 无需再先跑 `rev-parse`），并按 cwd 缓存结果 {@link GIT_STATUS_TTL_MS}；同一 cwd 的并发调用共享同一次子进程。
 * TTL 很短，回合间隔通常更长，所以 Agent 用工具改完文件后的下一回合仍能看到新状态。
 */
import { execFile } from 'node:child_process';

const GIT_TIMEOUT_MS = 2000;
const MAX_LINE_CHARS = 256;
/** 同一 cwd 的摘要复用时长；短到不影响下一回合看到工具改动，长到能吸收同一时刻的并发回合。 */
export const GIT_STATUS_TTL_MS = 2000;
/** git 明确回答「不是仓库」时的复用时长（超时等其他错误不算）：部署目录通常没有 .git，没必要每回合都起一个 git 进程。 */
export const GIT_STATUS_MISS_TTL_MS = 60_000;

interface CacheEntry {
  expiresAt: number;
  readonly value: Promise<string | null>;
}

const cache = new Map<string, CacheEntry>();

class NotARepositoryError extends Error {}

function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
      if (err) reject(/not a git repository/i.test(stderr) ? new NotARepositoryError() : err);
      else resolve(stdout);
    });
  });
}

async function readGitStatusLine(cwd: string, onNotRepository: () => void): Promise<string | null> {
  let raw: string;
  try {
    // 非工作树（普通目录、.git 内部、裸仓库）时 git 以非零码退出 → null。
    // --branch 首行形如 `## main...origin/main [ahead 1]`；无提交时为 `## No commits yet on main`
    raw = await runGit(cwd, ['status', '--short', '--branch']);
  } catch (error) {
    if (error instanceof NotARepositoryError) onNotRepository();
    return null;
  }
  const lines = raw.split('\n').filter(Boolean);
  const header = lines[0]?.startsWith('##') ? lines.shift()! : '';
  const branch = header.replace(/^##\s*/, '').replace(/\.\.\..*$/, '').replace(/^No commits yet on /, '') || 'unknown';
  const aheadBehind = header.match(/\[(ahead \d+|behind \d+|ahead \d+, behind \d+)\]/)?.[1];

  const counts = new Map<string, number>();
  for (const entry of lines) {
    const xy = entry.slice(0, 2);
    if (xy === '??') {
      counts.set('?', (counts.get('?') ?? 0) + 1);
      continue;
    }
    for (const ch of xy) {
      if (ch === ' ' || ch === '?') continue;
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
  }
  const parts: string[] = [];
  // 常见状态优先：M 修改、A 新增、D 删除、R 改名、? 未跟踪
  for (const key of ['M', 'A', 'D', 'R', 'C', 'U', '?']) {
    const n = counts.get(key);
    if (n) parts.push(`${n}${key}`);
  }
  let line = `Git: ${branch}${parts.length ? ` | ${parts.join(' ')}` : ' | clean'}${aheadBehind ? ` | ${aheadBehind}` : ''}`;
  if (line.length > MAX_LINE_CHARS) line = line.slice(0, MAX_LINE_CHARS - 1) + '…';
  return line;
}

/**
 * 返回单行 git 摘要，如 `Git: main | 3M 1A 2? | ahead 1`；非 git 仓库或失败返回 null。
 * 同一 cwd 在 {@link GIT_STATUS_TTL_MS} 内复用上一次结果；确认不是仓库时复用 {@link GIT_STATUS_MISS_TTL_MS}。
 */
export function getGitStatusLine(cwd: string): Promise<string | null> {
  const now = Date.now();
  const hit = cache.get(cwd);
  if (hit && hit.expiresAt > now) return hit.value;
  // 顺手清掉过期项，避免 cwd 变化时缓存只增不减
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
  const entry: CacheEntry = {
    expiresAt: now + GIT_STATUS_TTL_MS,
    value: readGitStatusLine(cwd, () => { entry.expiresAt = now + GIT_STATUS_MISS_TTL_MS; }),
  };
  cache.set(cwd, entry);
  return entry.value;
}

/** 清空缓存（测试用；或调用方明确知道仓库状态刚变化时）。 */
export function clearGitStatusCache(): void {
  cache.clear();
}
