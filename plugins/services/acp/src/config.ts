import { getAcpPreset } from './presets.js';

/**
 * Configuration types, preset expansion, normalization, and minimal child-process
 * environment builder for `@zhin.js/acp` (ADR 0070).
 */

export interface AcpAgentConfig {
  /** Optional built-in preset ID (e.g. `claude`, `codex`, `cursor`, `antigravity`, `deepseek`, `grok`, `opencode`, `gemini`). */
  readonly preset?: string;
  readonly displayName?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly defaultCwd?: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface AcpPluginConfig {
  readonly enabled?: boolean;
  readonly defaultAgent?: string;
  readonly allowedRoots?: readonly string[];
  readonly maxSessions?: number;
  readonly idleTimeoutMs?: number;
  readonly promptTimeoutMs?: number;
  readonly permissionTimeoutMs?: number;
  readonly progressThrottleMs?: number;
  readonly agents?: Readonly<Record<string, AcpAgentConfig>>;
}

export interface ResolvedAcpAgentConfig {
  readonly id: string;
  readonly presetId?: string;
  readonly displayName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly defaultCwd?: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface ResolvedAcpConfig {
  readonly enabled: boolean;
  readonly defaultAgent?: string;
  readonly allowedRoots: readonly string[];
  readonly maxSessions: number;
  readonly idleTimeoutMs: number;
  readonly promptTimeoutMs: number;
  readonly permissionTimeoutMs: number;
  readonly progressThrottleMs: number;
  readonly agents: Readonly<Record<string, ResolvedAcpAgentConfig>>;
}

export const DEFAULT_MAX_SESSIONS = 4;
export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_PROMPT_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_PERMISSION_TIMEOUT_MS = 2 * 60 * 1000;
export const DEFAULT_PROGRESS_THROTTLE_MS = 3000;

/**
 * Safe baseline environment variables inherited by ACP subprocesses.
 * Host secrets (bot tokens, DB credentials, API keys not explicitly listed in `agent.env`)
 * are intentionally excluded.
 */
const SAFE_BASE_ENV_KEYS = new Set<string>([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'SYSTEMROOT',
  'COMSPEC',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'NO_PROXY',
  'no_proxy',
]);

function positiveInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const rounded = Math.floor(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function normalizeStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string' && key.trim()) {
      result[key.trim()] = entry;
    }
  }
  return result;
}

export function resolveAcpConfig(raw: unknown): ResolvedAcpConfig {
  const input = (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw
    : {}) as Partial<AcpPluginConfig>;

  const allowedRoots = Array.isArray(input.allowedRoots)
    ? input.allowedRoots
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      .map((entry) => entry.trim())
    : [];

  const agents: Record<string, ResolvedAcpAgentConfig> = {};
  if (input.agents && typeof input.agents === 'object' && !Array.isArray(input.agents)) {
    for (const [rawId, rawAgent] of Object.entries(input.agents)) {
      const id = rawId.trim();
      if (!id || !rawAgent || typeof rawAgent !== 'object') continue;
      const preset = getAcpPreset(typeof rawAgent.preset === 'string' ? rawAgent.preset : undefined);
      const command = typeof rawAgent.command === 'string' && rawAgent.command.trim()
        ? rawAgent.command.trim()
        : (preset?.command ?? '');
      if (!command) continue;
      const args = Array.isArray(rawAgent.args)
        ? rawAgent.args.filter((arg): arg is string => typeof arg === 'string')
        : (preset ? [...preset.args] : []);
      const displayName = typeof rawAgent.displayName === 'string' && rawAgent.displayName.trim()
        ? rawAgent.displayName.trim()
        : (preset?.displayName ?? id);
      const defaultCwd = typeof rawAgent.defaultCwd === 'string' && rawAgent.defaultCwd.trim()
        ? rawAgent.defaultCwd.trim()
        : undefined;
      agents[id] = Object.freeze({
        id,
        ...(preset ? { presetId: preset.id } : {}),
        displayName,
        command,
        args: Object.freeze(args),
        ...(defaultCwd ? { defaultCwd } : {}),
        env: Object.freeze(normalizeStringRecord(rawAgent.env)),
      });
    }
  }

  const agentIds = Object.keys(agents);
  const explicitDefault = typeof input.defaultAgent === 'string' && input.defaultAgent.trim()
    ? input.defaultAgent.trim()
    : undefined;
  const defaultAgent = explicitDefault && agents[explicitDefault]
    ? explicitDefault
    : agentIds.length === 1
      ? agentIds[0]
      : undefined;

  return Object.freeze({
    enabled: input.enabled !== false,
    ...(defaultAgent ? { defaultAgent } : {}),
    allowedRoots: Object.freeze(allowedRoots),
    maxSessions: positiveInt(input.maxSessions, DEFAULT_MAX_SESSIONS, 1, 32),
    idleTimeoutMs: positiveInt(input.idleTimeoutMs, DEFAULT_IDLE_TIMEOUT_MS, 10_000, 24 * 60 * 60 * 1000),
    promptTimeoutMs: positiveInt(input.promptTimeoutMs, DEFAULT_PROMPT_TIMEOUT_MS, 5_000, 60 * 60 * 1000),
    permissionTimeoutMs: positiveInt(input.permissionTimeoutMs, DEFAULT_PERMISSION_TIMEOUT_MS, 5_000, 15 * 60 * 1000),
    progressThrottleMs: positiveInt(input.progressThrottleMs, DEFAULT_PROGRESS_THROTTLE_MS, 0, 60_000),
    agents: Object.freeze(agents),
  });
}

/**
 * Build a minimal environment for an ACP child process:
 * safe baseline vars from `hostEnv` + explicit allowlisted overrides from `agent.env`.
 */
export function buildSafeChildEnv(
  agentEnv: Readonly<Record<string, string>>,
  hostEnv: Readonly<NodeJS.ProcessEnv> = process.env,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of SAFE_BASE_ENV_KEYS) {
    const value = hostEnv[key];
    if (typeof value === 'string') {
      result[key] = value;
    }
  }
  for (const [key, value] of Object.entries(agentEnv)) {
    result[key] = value;
  }
  return result;
}
