import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
} from 'zhin.js';
import { redactSecretText } from '@zhin.js/logger';
import { probeAllPresets, probeBinaryOnPath, renderPresetYamlSnippet } from './presets.js';
import { acpPoolToken } from './runtime.js';
import type { AcpSessionPool } from './session-pool.js';

export type AcpConsoleAgentItem = {
  readonly id: string;
  readonly displayName: string;
  readonly presetId: string;
  readonly command: string;
  readonly defaultCwd: string;
  readonly cliStatus: string;
  readonly installed: boolean;
  readonly resolvedPath: string;
};

export type AcpConsoleSessionItem = {
  readonly ref: string;
  readonly sessionId: string;
  readonly agentId: string;
  readonly agentDisplayName: string;
  readonly cwd: string;
  readonly status: 'idle' | 'running';
  readonly pid: string;
  readonly lastActiveAt: number;
};

export type AcpConsolePresetItem = {
  readonly id: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly command: string;
  readonly cliStatus: string;
  readonly installed: boolean;
  readonly resolvedPath: string;
  readonly installCommand: string;
  readonly authHint: string;
  readonly docsUrl: string;
  readonly notes: string;
  readonly yamlSnippet: string;
};

export type AcpConsoleSnapshot = {
  readonly enabled: boolean;
  readonly defaultAgent: string;
  readonly configuredAgentCount: number;
  readonly activeSessionCount: number;
  readonly readyPresetCount: number;
  readonly maxSessions: number;
  readonly allowedRoots: readonly string[];
  readonly allowedRootsText: string;
  readonly sessions: readonly AcpConsoleSessionItem[];
  readonly agents: readonly AcpConsoleAgentItem[];
  readonly presets: readonly AcpConsolePresetItem[];
};

export type AcpConsolePromptResult = {
  readonly ref: string;
  readonly sessionId: string;
  readonly agentId: string;
  readonly agentDisplayName: string;
  readonly cwd: string;
  readonly stopReason: string;
  readonly reply: string;
  readonly toolCalls: readonly { readonly title: string; readonly status: string }[];
};

function resolvePool(
  provided: AcpSessionPool | undefined,
  call: PluginConsoleRpcCall,
): AcpSessionPool {
  if (provided) return provided;
  const runtimeWithUse = call.runtime as { use?: (token: typeof acpPoolToken) => AcpSessionPool } | undefined;
  const fromRuntime = runtimeWithUse?.use?.(acpPoolToken);
  if (fromRuntime) return fromRuntime;
  throw new PluginConsoleRpcError('unavailable', 'ACP 协作者服务尚未就绪');
}

export async function buildAcpConsoleSnapshot(pool: AcpSessionPool): Promise<AcpConsoleSnapshot> {
  const [presets, configuredAgents] = await Promise.all([
    probeAllPresets(),
    Promise.all(
      pool.listAgents().map(async (agent): Promise<AcpConsoleAgentItem> => {
        const resolvedPath = await probeBinaryOnPath(agent.command);
        const installed = resolvedPath !== undefined;
        const cmdLine = agent.args.length > 0 ? `${agent.command} ${agent.args.join(' ')}` : agent.command;
        return {
          id: agent.id,
          displayName: agent.displayName,
          presetId: agent.presetId ?? 'custom',
          command: cmdLine,
          defaultCwd: agent.defaultCwd ?? '',
          cliStatus: installed ? '已就绪' : '未检测到 CLI',
          installed,
          resolvedPath: resolvedPath ?? '',
        };
      }),
    ),
  ]);

  const sessions: AcpConsoleSessionItem[] = pool.listSessions().map((s) => ({
    ref: `#${s.ref}`,
    sessionId: s.sessionId,
    agentId: s.agentId,
    agentDisplayName: s.agentDisplayName,
    cwd: s.cwd,
    status: s.status,
    pid: s.pid !== undefined ? String(s.pid) : '-',
    lastActiveAt: s.lastActiveAt,
  }));

  const presetItems: AcpConsolePresetItem[] = presets.map((preset) => ({
    id: preset.id,
    displayName: preset.displayName,
    vendor: preset.vendor,
    command: preset.args.length > 0 ? `${preset.command} ${preset.args.join(' ')}` : preset.command,
    cliStatus: preset.installed ? '已安装' : '未安装',
    installed: preset.installed,
    resolvedPath: preset.resolvedPath ?? '',
    installCommand: preset.installCommand,
    authHint: preset.authHint,
    docsUrl: preset.docsUrl,
    notes: preset.notes,
    yamlSnippet: renderPresetYamlSnippet(preset),
  }));

  return {
    enabled: pool.config.enabled,
    defaultAgent: pool.config.defaultAgent ?? '',
    configuredAgentCount: configuredAgents.length,
    activeSessionCount: sessions.length,
    readyPresetCount: presetItems.filter((p) => p.installed).length,
    maxSessions: pool.config.maxSessions,
    allowedRoots: [...pool.config.allowedRoots],
    allowedRootsText: pool.config.allowedRoots.length > 0
      ? pool.config.allowedRoots.join(', ')
      : '尚未配置',
    sessions,
    agents: configuredAgents,
    presets: presetItems,
  };
}

export function createAcpConsoleRpc(pool?: AcpSessionPool): PluginConsoleRpc {
  return definePluginConsoleRpc({
    permissions: [{ id: 'acp:write', level: 'manage', description: '管理 ACP 编程协作者会话与派发任务' }],
    status: {
      page: 'index',
      requiredPermissions: ['acp:read'],
      async handler(_input, call) {
        return buildAcpConsoleSnapshot(resolvePool(pool, call));
      },
    },
    actions: {
      'send-prompt': {
        page: 'index',
        requiredPermissions: ['acp:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<AcpConsolePromptResult> {
          const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
          if (!prompt) {
            throw new PluginConsoleRpcError('invalid_input', '请输入要交给协作者执行的任务描述');
          }
          const agentId = typeof input.agentId === 'string' && input.agentId.trim() ? input.agentId.trim() : undefined;
          const cwd = typeof input.cwd === 'string' && input.cwd.trim() ? input.cwd.trim() : undefined;
          const sessionRef = typeof input.sessionRef === 'string' && input.sessionRef.trim() ? input.sessionRef.trim() : undefined;
          const newSession = input.newSession === true;

          const activePool = resolvePool(pool, call);
          if (!activePool.config.enabled) {
            throw new PluginConsoleRpcError('unavailable', 'ACP 协作者服务已禁用（acp.enabled: false）');
          }
          try {
            const result = await activePool.send({
              conversationKey: 'console:workbench',
              prompt,
              agentId,
              cwd,
              sessionRef,
              newSession,
              allowCrossConversation: Boolean(sessionRef),
            });
            return {
              ref: `#${result.ref}`,
              sessionId: result.sessionId,
              agentId: result.agentId,
              agentDisplayName: result.agentDisplayName,
              cwd: result.cwd,
              stopReason: result.stopReason,
              reply: result.text ? redactSecretText(result.text) : '（协作者已完成，未输出文本内容）',
              toolCalls: result.toolCalls.map((tc) => ({
                title: redactSecretText(tc.title),
                status: tc.status ?? 'done',
              })),
            };
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            throw new PluginConsoleRpcError('unavailable', redactSecretText(msg));
          }
        },
      },
      'cancel-session': {
        page: 'index',
        requiredPermissions: ['acp:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const target = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
          if (!target) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要中断的会话 ID 或短编号');
          }
          const cancelled = resolvePool(pool, call).cancel(target, undefined, { allowCrossConversation: true });
          if (!cancelled) {
            throw new PluginConsoleRpcError('not_found', `未找到活跃会话：${target}`);
          }
          return { cancelled: cancelled.sessionId, ref: `#${cancelled.ref}` };
        },
      },
      'close-session': {
        page: 'index',
        requiredPermissions: ['acp:write'],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) {
          const target = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
          if (!target) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要关闭的会话 ID 或短编号');
          }
          const closed = await resolvePool(pool, call).close(target, undefined, { allowCrossConversation: true });
          if (closed.length === 0) {
            throw new PluginConsoleRpcError('not_found', `未找到可关闭的会话：${target}`);
          }
          return { closedCount: closed.length };
        },
      },
      'close-all': {
        page: 'index',
        requiredPermissions: ['acp:write'],
        async handler(_input, call) {
          const closed = await resolvePool(pool, call).close('all', undefined, { allowCrossConversation: true });
          return { closedCount: closed.length };
        },
      },
      'reap-idle': {
        page: 'index',
        requiredPermissions: ['acp:write'],
        async handler(_input, call) {
          const reaped = await resolvePool(pool, call).reapIdleSessions();
          return { reaped };
        },
      },
    },
  });
}
