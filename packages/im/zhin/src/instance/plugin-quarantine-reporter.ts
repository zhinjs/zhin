/**
 * Whether this instance may start without a failing Plugin (ADR 0072), and who hears about it: the
 * log gets the error and its stack, the gateway the list (`zhin status`, health, alerts, rollback of
 * a package transaction).
 */
import { MAX_QUARANTINE_ERROR_LENGTH, PLUGIN_QUARANTINE_ENV, type InstanceToGatewayMessage } from '@zhin.js/http/bridge';
import { REQUIRED_PLUGINS_KEY, type PluginQuarantineOptions, type QuarantinedPlugin } from '@zhin.js/runtime';
import { attentionFailureReason } from './console/attention.js';
import { describeQuarantinedPlugin, pluginFailureStack } from './plugin-startup-error.js';

export interface PluginQuarantineReporterOptions {
  readonly channel: { send(message: InstanceToGatewayMessage): void } | undefined;
  /** `--once` checks that the project starts: there a failing Plugin is the answer. */
  readonly once: boolean;
  /** A one-time configuration migration still needs the complete Plugin tree to tell whose fields it moves. */
  readonly migrating: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly logError: (text: string) => void;
}

/** Undefined keeps the strict start: `--once`, `--standalone`, a pending migration, or a gateway that would not notice. */
export function createPluginQuarantine(options: PluginQuarantineReporterOptions): PluginQuarantineOptions | undefined {
  const { channel } = options;
  if (!channel || options.once || options.migrating || options.environment[PLUGIN_QUARANTINE_ENV] !== '1') return undefined;
  return {
    onQuarantined: (plugin, error) => {
      const stack = pluginFailureStack(plugin.stage, error);
      options.logError(`${describeQuarantinedPlugin(plugin)}${stack ? `\n${stack}` : ''}`);
    },
    onChange: (plugins) => {
      channel.send({ type: 'quarantine', payload: { plugins: reportableQuarantine(plugins) } });
    },
  };
}

/** The list as it may leave the log: a Plugin's error can quote its connection string or token. */
export function reportableQuarantine(plugins: readonly QuarantinedPlugin[]): readonly QuarantinedPlugin[] {
  return plugins.map(plugin => ({ ...plugin, error: attentionFailureReason(plugin.error).slice(0, MAX_QUARANTINE_ERROR_LENGTH) }));
}

/** Names in `required_plugins` no Plugin instance has: a typo there would protect nothing. */
export function undeclaredRequiredPlugins(document: Readonly<Record<string, unknown>>): readonly string[] {
  const required = document[REQUIRED_PLUGINS_KEY];
  const plugins = document.plugins && typeof document.plugins === 'object' ? document.plugins : {};
  return Array.isArray(required) ? required.filter(key => typeof key === 'string' && !Object.hasOwn(plugins, key)) : [];
}
