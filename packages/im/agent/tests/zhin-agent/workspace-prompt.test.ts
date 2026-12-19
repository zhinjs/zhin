import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { clearWorkspacePromptCache, resolveWorkspacePrompt } from '../../src/prompt/workspace-prompt.js';

describe('workspace-prompt', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-ws-prompt-'));
    clearWorkspacePromptCache();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('包内 fallback 可加载 orchestrator', () => {
    const text = resolveWorkspacePrompt('orchestrator', undefined, tmpDir);
    expect(text).toContain('# Orchestration');
    expect(text).not.toContain('spawn_task');
  });

  it('workspace 覆盖通用文件', () => {
    const promptsDir = path.join(tmpDir, 'prompts');
    fs.mkdirSync(promptsDir, { recursive: true });
    fs.writeFileSync(path.join(promptsDir, 'orchestrator.md'), '# Orchestration\n\n - custom base');
    const text = resolveWorkspacePrompt('orchestrator', undefined, tmpDir);
    expect(text).toContain('custom base');
  });

  it('sdk 片段追加到通用段', () => {
    const promptsDir = path.join(tmpDir, 'prompts');
    fs.mkdirSync(promptsDir, { recursive: true });
    fs.writeFileSync(path.join(promptsDir, 'orchestrator.md'), 'base part');
    fs.writeFileSync(path.join(promptsDir, 'orchestrator.anthropic.md'), 'anthropic part');
    const text = resolveWorkspacePrompt('orchestrator', 'anthropic', tmpDir);
    expect(text).toContain('base part');
    expect(text).toContain('anthropic part');
  });

  it('缺 sdk 文件时 fallback 到通用', () => {
    const promptsDir = path.join(tmpDir, 'prompts');
    fs.mkdirSync(promptsDir, { recursive: true });
    fs.writeFileSync(path.join(promptsDir, 'deferred-worker.md'), 'worker only');
    const text = resolveWorkspacePrompt('deferred-worker', 'openai', tmpDir);
    expect(text).toBe('worker only');
  });

  it('工作区文件新建、修改、删除后下一次解析即生效（缓存按文件签名失效）', () => {
    const promptsDir = path.join(tmpDir, 'prompts');
    const file = path.join(promptsDir, 'orchestrator.md');

    expect(resolveWorkspacePrompt('orchestrator', undefined, tmpDir)).toContain('# Orchestration');

    fs.mkdirSync(promptsDir, { recursive: true });
    fs.writeFileSync(file, 'first version');
    expect(resolveWorkspacePrompt('orchestrator', undefined, tmpDir)).toBe('first version');
    expect(resolveWorkspacePrompt('orchestrator', undefined, tmpDir)).toBe('first version');

    fs.writeFileSync(file, 'second, longer version');
    expect(resolveWorkspacePrompt('orchestrator', undefined, tmpDir)).toBe('second, longer version');

    fs.rmSync(file);
    const fallback = resolveWorkspacePrompt('orchestrator', undefined, tmpDir);
    expect(fallback).toContain('# Orchestration');
    expect(fallback).not.toContain('second');
  });

  it('同尺寸改写也能失效（mtime 变化）', () => {
    const promptsDir = path.join(tmpDir, 'prompts');
    const file = path.join(promptsDir, 'compaction.md');
    fs.mkdirSync(promptsDir, { recursive: true });
    fs.writeFileSync(file, 'aaaa');
    expect(resolveWorkspacePrompt('compaction', undefined, tmpDir)).toBe('aaaa');
    fs.writeFileSync(file, 'bbbb');
    const future = new Date(Date.now() + 5_000);
    fs.utimesSync(file, future, future);
    expect(resolveWorkspacePrompt('compaction', undefined, tmpDir)).toBe('bbbb');
  });

  it('不同工作区互不串缓存', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-ws-prompt-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'prompts'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'prompts', 'deferred-worker.md'), 'workspace A');
      expect(resolveWorkspacePrompt('deferred-worker', undefined, tmpDir)).toBe('workspace A');
      expect(resolveWorkspacePrompt('deferred-worker', undefined, other)).not.toContain('workspace A');
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});
