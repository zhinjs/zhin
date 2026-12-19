/**
 * 工作区 prompts/{role}.md + prompts/{role}.{sdk}.md，包内默认 fallback。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 包内默认 prompts 目录。源码（`src/prompt/`）旁边就有 `prompts/`；发布产物是 esbuild 打包的
 * （ADR 0068），本模块可能落在 `lib/_chunks/` 里，`prompts/` 由构建复制到 `lib/prompt/prompts/`，
 * 所以先看模块旁边，再从包根找。
 */
function resolvePackagePromptsDir(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const besideModule = path.join(moduleDir, 'prompts');
  if (fs.existsSync(besideModule)) return besideModule;
  for (let dir = moduleDir; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      return path.join(dir, 'lib', 'prompt', 'prompts');
    }
    if (path.dirname(dir) === dir) return besideModule;
  }
}

const PACKAGE_PROMPTS_DIR = resolvePackagePromptsDir();

export type WorkspacePromptRole = 'orchestrator' | 'deferred-worker' | 'compaction';

/**
 * 读 prompt 文件，按文件缓存。每轮 Agent 回合都会拼系统提示（编排段、压缩段），
 * 之前每次都 `readFileSync` 包内默认文件，并对工作区缺失的文件抛 ENOENT 再吞掉。
 *
 * - 包内默认 prompts 随包发布，运行中不会变：首次读后常驻缓存（开发时改 `src/prompt/prompts/` 需重启进程）。
 *   临时读失败（EMFILE、EIO 等）不缓存。
 * - 工作区 `prompts/` 由用户编辑：每次只 `statSync`（不存在时不抛错），
 *   mtime / ctime / size / inode 都没变就用缓存内容，变了才重读，所以改文件后下一轮即生效。
 */
interface PromptFileCacheEntry {
  /** null：文件不存在或不是普通文件 */
  readonly signature: string | null;
  readonly content: string | null;
}

const packagePromptCache = new Map<string, string | null>();
const workspacePromptCache = new Map<string, PromptFileCacheEntry>();

type PromptFileRead =
  | { readonly ok: true; readonly content: string | null }
  /** 读失败；`permanent` 表示文件不存在或不是普通文件，可以缓存这个结果 */
  | { readonly ok: false; readonly permanent: boolean };

function readPromptFileSync(filePath: string): PromptFileRead {
  try {
    const content = fs.readFileSync(filePath, 'utf-8').trim();
    return { ok: true, content: content || null };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return { ok: false, permanent: code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' };
  }
}

function statSignature(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!stat?.isFile()) return null;
    return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
  } catch {
    return null;
  }
}

function readPackagePromptFile(filePath: string): string | null {
  if (packagePromptCache.has(filePath)) return packagePromptCache.get(filePath) ?? null;
  const read = readPromptFileSync(filePath);
  // EMFILE / EIO 之类的临时失败不缓存，下次再试
  if (read.ok) packagePromptCache.set(filePath, read.content);
  else if (read.permanent) packagePromptCache.set(filePath, null);
  return read.ok ? read.content : null;
}

function readWorkspacePromptFile(filePath: string): string | null {
  const signature = statSignature(filePath);
  const cached = workspacePromptCache.get(filePath);
  if (cached && cached.signature === signature) return cached.content;
  if (signature === null) {
    workspacePromptCache.set(filePath, { signature, content: null });
    return null;
  }
  const read = readPromptFileSync(filePath);
  if (!read.ok) {
    // 读失败（权限、临时 I/O 错误）不缓存，下一轮重试
    workspacePromptCache.delete(filePath);
    return null;
  }
  workspacePromptCache.set(filePath, { signature, content: read.content });
  return read.content;
}

/** 测试用：清空 prompt 文件缓存 */
export function clearWorkspacePromptCache(): void {
  packagePromptCache.clear();
  workspacePromptCache.clear();
}

function resolveFirstExisting(
  workspacePromptsDir: string,
  filename: string,
): string | null {
  return readWorkspacePromptFile(path.join(workspacePromptsDir, filename))
    ?? readPackagePromptFile(path.join(PACKAGE_PROMPTS_DIR, filename));
}

/**
 * 解析 role 通用段 + 可选 sdk 差异段（workspace 优先，包内 fallback）。
 */
export function resolveWorkspacePrompt(
  role: WorkspacePromptRole,
  sdk?: string,
  workspaceDir?: string,
): string {
  const cwd = workspaceDir || process.cwd();
  const workspacePromptsDir = path.join(cwd, 'prompts');

  const base = resolveFirstExisting(workspacePromptsDir, `${role}.md`) ?? '';
  if (!sdk?.trim()) return base;

  const sdkPart = resolveFirstExisting(workspacePromptsDir, `${role}.${sdk.trim()}.md`);
  if (!sdkPart) return base;
  if (!base) return sdkPart;
  return `${base}\n\n${sdkPart}`;
}
