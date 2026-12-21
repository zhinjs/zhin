import { access, constants, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

export interface AcpAgentPreset {
  readonly id: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly installCommand: string;
  readonly authHint: string;
  readonly docsUrl: string;
  readonly notes: string;
}

export interface AcpPresetProbeResult extends AcpAgentPreset {
  readonly installed: boolean;
  readonly resolvedPath?: string;
}

/**
 * Curated presets for mainstream IDE/CLI coding agents supporting ACP (or ACP bridges).
 * Users can reference any preset in `zhin.config.yml` via `agents.<id>.preset` and
 * override `command` / `args` / `env` / `defaultCwd` as needed.
 */
export const ACP_AGENT_PRESETS: readonly AcpAgentPreset[] = Object.freeze([
  Object.freeze({
    id: 'claude',
    displayName: 'Claude Code',
    vendor: 'Anthropic',
    command: 'claude-code-acp',
    args: Object.freeze([]),
    installCommand: 'npm i -g @anthropic-ai/claude-code @zed-industries/claude-code-acp',
    authHint: '运行 `claude` 完成登录，或在 agent.env 配置 ANTHROPIC_API_KEY',
    docsUrl: 'https://github.com/zed-industries/claude-code-acp',
    notes: '官方 Claude Code 的 ACP 适配入口',
  }),
  Object.freeze({
    id: 'codex',
    displayName: 'OpenAI Codex',
    vendor: 'OpenAI',
    command: 'codex-acp',
    args: Object.freeze([]),
    installCommand: 'npm i -g @openai/codex @zed-industries/codex-acp',
    authHint: '运行 `codex login` 完成登录，或在 agent.env 配置 OPENAI_API_KEY',
    docsUrl: 'https://github.com/zed-industries/codex-acp',
    notes: 'OpenAI Codex CLI 的 ACP 适配入口',
  }),
  Object.freeze({
    id: 'cursor',
    displayName: 'Cursor Agent',
    vendor: 'Cursor',
    command: 'cursor-agent',
    args: Object.freeze(['acp']),
    installCommand: 'curl https://cursor.com/install -fsS | bash',
    authHint: '运行 `cursor-agent login` 完成 Cursor 账号登录',
    docsUrl: 'https://docs.cursor.com/cli',
    notes: 'Cursor CLI / IDE 代理（如命令名为 `agent`，可在配置中覆盖 command）',
  }),
  Object.freeze({
    id: 'antigravity',
    displayName: 'Google Antigravity',
    vendor: 'Google',
    command: 'agy',
    args: Object.freeze(['acp']),
    installCommand: '在 Antigravity 应用中启用 `agy` CLI（或按官方文档安装）',
    authHint: '使用本机 Antigravity 已登录会话凭据',
    docsUrl: 'https://antigravity.google',
    notes: 'Antigravity CLI 协作者（若使用自定义 ACP 桥接命令可覆盖 command/args）',
  }),
  Object.freeze({
    id: 'deepseek',
    displayName: 'DeepSeek Harness',
    vendor: 'DeepSeek',
    command: 'deepseek-harness',
    args: Object.freeze(['acp']),
    installCommand: '安装 DeepSeek Harness CLI 或将自定义 ACP 入口加入 PATH',
    authHint: '在 agent.env 配置 DEEPSEEK_API_KEY',
    docsUrl: 'https://platform.deepseek.com',
    notes: 'DeepSeek Harness 编程代理（可按实际安装的 CLI 覆盖 command/args）',
  }),
  Object.freeze({
    id: 'grok',
    displayName: 'Grok Bot / CLI',
    vendor: 'xAI',
    command: 'grok-acp',
    args: Object.freeze([]),
    installCommand: '安装 Grok CLI / ACP 适配桥接器并加入 PATH',
    authHint: '在 agent.env 配置 XAI_API_KEY',
    docsUrl: 'https://docs.x.ai',
    notes: 'Grok 编程协作者（可按本地桥接二进制覆盖 command/args）',
  }),
  Object.freeze({
    id: 'opencode',
    displayName: 'OpenCode',
    vendor: 'OpenCode',
    command: 'opencode',
    args: Object.freeze(['acp']),
    installCommand: 'curl -fsSL https://opencode.ai/install | bash',
    authHint: '运行 `opencode auth login` 或在 agent.env 配置对应模型 API Key',
    docsUrl: 'https://opencode.ai/docs',
    notes: '原生内置 `opencode acp` 子命令',
  }),
  Object.freeze({
    id: 'gemini',
    displayName: 'Gemini CLI',
    vendor: 'Google',
    command: 'gemini',
    args: Object.freeze(['--experimental-acp']),
    installCommand: 'npm i -g @google/gemini-cli',
    authHint: '运行 `gemini` 完成 Google 登录，或在 agent.env 配置 GEMINI_API_KEY',
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
    notes: 'Google Gemini CLI 原生 ACP 模式',
  }),
]);

const PRESET_MAP = new Map<string, AcpAgentPreset>(
  ACP_AGENT_PRESETS.map((preset) => [preset.id, preset]),
);

export function getAcpPreset(id: string | undefined): AcpAgentPreset | undefined {
  if (!id) return undefined;
  return PRESET_MAP.get(id.trim().toLowerCase());
}

/**
 * Pure filesystem PATH lookup (`fs.access(X_OK)`) — never executes the binary.
 */
export async function probeBinaryOnPath(
  command: string,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<string | undefined> {
  const trimmed = command.trim();
  if (!trimmed) return undefined;

  const isWin = process.platform === 'win32';
  const mode = isWin ? constants.F_OK : constants.X_OK;
  const exts = isWin
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];

  const tryCandidate = async (candidate: string): Promise<string | undefined> => {
    for (const ext of exts) {
      const full = ext && !candidate.toLowerCase().endsWith(ext.toLowerCase())
        ? `${candidate}${ext}`
        : candidate;
      try {
        await access(full, mode);
        const info = await stat(full);
        if (info.isFile()) return full;
      } catch {
        // Continue checking
      }
    }
    return undefined;
  };

  if (isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
    return tryCandidate(trimmed);
  }

  const pathEnv = env.PATH ?? env.Path ?? '';
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const hit = await tryCandidate(join(dir, trimmed));
    if (hit) return hit;
  }
  return undefined;
}

export async function probeAllPresets(
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<readonly AcpPresetProbeResult[]> {
  return Promise.all(
    ACP_AGENT_PRESETS.map(async (preset) => {
      const resolvedPath = await probeBinaryOnPath(preset.command, env);
      return Object.freeze({
        ...preset,
        installed: resolvedPath !== undefined,
        ...(resolvedPath ? { resolvedPath } : {}),
      });
    }),
  );
}

export function renderPresetYamlSnippet(preset: AcpAgentPreset): string {
  return [
    'acp:',
    '  enabled: true',
    `  defaultAgent: ${preset.id}`,
    '  allowedRoots:',
    '    - /path/to/your/projects',
    '  agents:',
    `    ${preset.id}:`,
    `      preset: ${preset.id}`,
  ].join('\n');
}
