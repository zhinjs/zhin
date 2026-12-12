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
