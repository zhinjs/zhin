/**
 * A start that failed because of one Plugin says which one, and how to get the bot back: `zhin: boom`
 * alone names neither the Plugin nor a way out.
 */
import { childPluginId, rootPluginId, type PluginFailure, type PluginFailureStage } from '@zhin.js/kernel';
import type { QuarantinedPlugin } from '@zhin.js/runtime';

const STAGE_TEXT: Readonly<Record<PluginFailureStage, string>> = Object.freeze({
  resolve: '无法解析',
  config: '配置无效',
  load: '加载失败',
  setup: '启动失败',
  capability: '加载命令、中间件等能力文件失败',
});

/** `badplug（zhin.js-badplug）`, or the project itself for the Root Plugin. */
export function pluginFailureLabel(failure: PluginFailure): string {
  if (failure.owner === rootPluginId()) return '项目自身的插件';
  const key = pluginInstanceKeyOf(failure);
  return `插件 ${key}${failure.packageName && failure.packageName !== key ? `（${failure.packageName}）` : ''}`;
}

/** Instance key below the Root (`zhin disable <key>`); undefined for the Root itself. */
export function pluginInstanceKeyOf(failure: PluginFailure): string | undefined {
  return failure.owner === rootPluginId() ? undefined : String(failure.owner).split('/')[1];
}

/** Log of a Plugin the bot starts without (ADR 0072). */
export function describeQuarantinedPlugin(plugin: QuarantinedPlugin): string {
  const label = pluginFailureLabel({ owner: childPluginId(rootPluginId(), plugin.instanceKey), stage: plugin.stage, packageName: plugin.packageName });
  return `${label}${STAGE_TEXT[plugin.stage]}，已在没有它的情况下启动：${plugin.error}\n`
    + `修好后 zhin restart；不再需要就停用它：zhin disable ${plugin.instanceKey}`;
}

export function describePluginFailure(failure: PluginFailure, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${pluginFailureLabel(failure)}${STAGE_TEXT[failure.stage]}：${message}`;
}

/** The last line `zhin start` prints; the original error, with its stack, is the `cause`. */
export class PluginStartupError extends Error {
  readonly code = 'ZHIN_PLUGIN_STARTUP_FAILED';
  constructor(readonly failure: PluginFailure, cause: unknown) {
    const key = pluginInstanceKeyOf(failure);
    super(
      `${describePluginFailure(failure, cause)}${key ? `\n可以先停用它再启动：zhin disable ${key}（修好后 zhin enable ${key}）` : ''}`,
      { cause },
    );
    this.name = 'PluginStartupError';
  }
}

/** Stack of the Plugin's own error for the log; a resolution or configuration error has none worth reading. */
export function pluginStartupStack(error: unknown): string | undefined {
  return error instanceof PluginStartupError ? pluginFailureStack(error.failure.stage, error.cause) : undefined;
}

export function pluginFailureStack(stage: PluginFailureStage, error: unknown): string | undefined {
  if (stage === 'resolve' || stage === 'config') return undefined;
  // Stacks only: a printed error object would also show its properties (request headers, bodies).
  const stacks: string[] = [];
  for (let cause = error; cause instanceof Error && stacks.length < 5; cause = cause.cause) {
    stacks.push(cause.stack ?? String(cause));
  }
  return stacks.join('\nCaused by: ') || undefined;
}
