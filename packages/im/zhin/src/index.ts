/**
 * Zhin's batteries-included IM facade. AI and Agent capabilities remain opt-in subpaths.
 * @module zhin.js
 */
// ================================================================================================
// zhin.js 1.1.x stable line — IM 核心（<10MB production 闭包目标）
// AI/Agent：请安装 @zhin.js/agent 或 import from 'zhin.js/agent'
// ================================================================================================

export * from '@zhin.js/core';
export * from '@zhin.js/kernel';
// Core wraps these kernel IM identity helpers with its own signatures; the facade keeps Core's.
export { resolveIMSessionId, resolveIMSceneSessionId, resolveIMSceneIdForSession, type IMSceneKind } from '@zhin.js/core';
export { command, handler, middleware, component, schedule } from './ambient-helpers.js';
// One definer per capability, same call in both places: `commands/hello/index.ts` → `export default
// defineCommand(...)`, or `plugin.ts` → `export const hello = defineCommand(...)`. (defineComponent comes from core.)
export { defineCommand } from '@zhin.js/core/feature/command';
export { defineHandler } from '@zhin.js/core/feature/handler';
export { defineMiddleware } from '@zhin.js/core/feature/middleware';
export { defineSchedule } from '@zhin.js/schedule-feature';
export { checkPermissions, permissionHostToken, type PermissionContext, type PermissionSubject } from '@zhin.js/permission';

export { default as logger, formatCompact, formatCompactLog, formatCompactUsage, truncatePreview } from '@zhin.js/logger';

declare module 'zhin.js' {
  interface Models {
    unified_inbox_message: object;
    unified_inbox_request: object;
    unified_inbox_notice: object;
    unified_inbox_reaction: object;
  }
}
