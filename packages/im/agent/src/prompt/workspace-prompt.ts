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

function readPromptFileSync(filePath: string): string | null {
  try {
    const content = fs.readFileSync(filePath, 'utf-8').trim();
    return content || null;
  } catch {
    return null;
  }
}

function resolveFirstExisting(
  dirs: string[],
  filename: string,
): string | null {
  for (const dir of dirs) {
    const filePath = path.join(dir, filename);
    const content = readPromptFileSync(filePath);
    if (content) return content;
  }
  return null;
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
  const dirs = [path.join(cwd, 'prompts'), PACKAGE_PROMPTS_DIR];

  const base = resolveFirstExisting(dirs, `${role}.md`) ?? '';
  if (!sdk?.trim()) return base;

  const sdkPart = resolveFirstExisting(dirs, `${role}.${sdk.trim()}.md`);
  if (!sdkPart) return base;
  if (!base) return sdkPart;
  return `${base}\n\n${sdkPart}`;
}
