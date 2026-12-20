import { isNodeVersionSupported as nodeVersionSupported, NODE_VERSION_RANGE } from '@zhin.js/plugin-runtime/js-runtime';

/**
 * 与 create-zhin-app / 仓库 engines 一致。下限来自 @zhin.js/ai 依赖的 undici 8（engines >=22.19.0，
 * Node 20 上会因缺少 webidl.util.markAsUncloneable 崩溃）。定义在 `@zhin.js/plugin-runtime/js-runtime`。
 */
export const NODE_ENGINES_HINT = NODE_VERSION_RANGE;

export function isNodeVersionSupported(version = process.version): boolean {
  return nodeVersionSupported(version);
}

export function formatNodeRequirementMessage(version = process.version): string {
  return isNodeVersionSupported(version)
    ? `${version} (${NODE_ENGINES_HINT})`
    : `${version}（需要 ${NODE_ENGINES_HINT}）`;
}
