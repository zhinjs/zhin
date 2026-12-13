/**
 * `zhin uninstall` of a name that is neither a dependency of the project nor a declared plugin
 * instance (#1250 uninstall-unknown-package-reports-success): refused instead of reporting a
 * successful uninstall that changed nothing.
 */
export function notInstalledMessage(names: readonly string[]): string {
  return `${names.join(', ')} 没有安装（不是本项目的依赖，也不是已声明的插件实例），没有可卸载的内容；查看已安装的插件：zhin packages list`;
}

export class PluginNotInstalledError extends Error {
  constructor(readonly request: string) {
    super(notInstalledMessage([request]));
    this.name = 'PluginNotInstalledError';
  }
}

/** Why an uninstall has something to remove: a declared instance, a dependency, or a config section. */
export type UninstallPresence = 'declared' | 'dependency' | 'config';

/** What the uninstall plan (`PluginManagementWorkflow.planUninstall`) knows about one name. */
export interface UninstallPresenceState {
  /** The package the name resolves to (an instanceKey resolves to its declared package). */
  readonly packageName?: string;
  readonly declared: boolean;
  /** A top-level config section under the name's instanceKey. */
  readonly hasConfig?: boolean;
}

/**
 * The one rule for "is this installed" shared by the CLI, the gateway and the workflow (#1250 b125):
 * a declared instance, a dependency in package.json (root or workspace member; the name as written or
 * the package it resolves to), or a config section. A package that merely resolves from node_modules
 * does not count: with npm / yarn / hoisted layouts every transitive dependency resolves.
 * `undefined` when there is nothing to uninstall.
 */
export function uninstallPresence(request: string, state: UninstallPresenceState, dependencies: ReadonlySet<string>): UninstallPresence | undefined {
  if (state.declared) return 'declared';
  if (dependencies.has(request) || (state.packageName !== undefined && dependencies.has(state.packageName))) return 'dependency';
  if (state.hasConfig === true) return 'config';
  return undefined;
}
