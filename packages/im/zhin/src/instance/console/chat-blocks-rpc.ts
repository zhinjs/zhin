/**
 * `chat-blocks.list|add|remove` Console RPC (permission `iam.manage`; adapter / endpoint-scoped
 * bindings count for every scope under them, see `featureScopeTarget`).
 */
import { isDatabaseBusyError } from '@zhin.js/http';
import { isConsoleChatBlocksRpcType, type ConsoleChatBlockEntry, type ConsoleChatBlocksRpcType, type ConsoleFeatureLevel } from '@zhin.js/console';
import { chatRoleEntryAppliesTo, chatRoleIncludes, chatScopeCovers, isChatIdentity, normalizeChatRoleScope } from '@zhin.js/core';
import { ChatBlockStorageUnavailableError, grantsTouchedByBlock, roleTouchedByBlock, type ChatBlockEntry, type ChatBlockStore } from '../chat-blocks.js';
import type { InstanceChatRoleService } from '../chat-roles.js';
import { FeatureRpcError, readScope, type FeatureRpcReply } from './console-feature-rpc.js';

export interface ChatBlocksRpcContext {
  readonly blocks?: ChatBlockStore;
  readonly roles?: InstanceChatRoleService;
  /** `iam.manage` at a scope. Deny by default. */
  readonly authorize?: (request: Readonly<{ type: ConsoleChatBlocksRpcType; level: ConsoleFeatureLevel; key?: string }>) => boolean;
  readonly actor?: string;
  readonly publishEvent?: (type: string, data: unknown) => void;
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Dispatches `chat-blocks.*`; null means the type belongs elsewhere. */
export async function dispatchChatBlocksConsoleRpc(message: Record<string, unknown>, context: ChatBlocksRpcContext): Promise<FeatureRpcReply | null> {
  const type = message.type;
  if (!isConsoleChatBlocksRpcType(type)) return null;
  const input = record(message.data) ? message.data : message;
  try {
    const { level, key } = readScope(input);
    let scope: string;
    try { scope = normalizeChatRoleScope(level, key ?? ''); } catch (error) { throw new FeatureRpcError(400, (error as Error).message); }
    const allows = (at: ConsoleFeatureLevel, atKey: string) => {
      try { return context.authorize?.({ type, level: at, ...(atKey ? { key: atKey } : {}) }) === true; } catch { return false; }
    };
    if (!allows(level, scope)) throw new FeatureRpcError(403, '没有 iam.manage 权限');
    const { blocks, roles } = context;
    if (!blocks || !roles) throw new FeatureRpcError(503, '黑名单不可用');
    let data: unknown;
    if (type === 'chat-blocks.list') {
      const view = (entry: ChatBlockEntry): ConsoleChatBlockEntry => {
        const displayName = roles.store.principals.identity(entry)?.lastDisplayName;
        return Object.freeze({ ...entry, ...(displayName ? { displayName } : {}) });
      };
      data = Object.freeze({ blocks: Object.freeze(blocks.list().filter(entry => chatScopeCovers(scope, entry.key)).map(view)) });
    } else {
      const identity = { adapter: input.adapter, userId: input.userId };
      if (!isChatIdentity(identity)) throw new FeatureRpcError(400, 'adapter 必须是适配器实例别名，userId 必须是平台用户 id');
      if (!chatRoleEntryAppliesTo({ key: scope }, identity)) throw new FeatureRpcError(400, '该范围只能拉黑同一适配器上的用户');
      const target = { level, key: scope, ...identity };
      if (type === 'chat-blocks.add' && roleTouchedByBlock(roles, identity, scope) === 'owner') {
        throw new FeatureRpcError(409, '对方是机器人主人，不能拉黑；请先撤销其 owner 角色', { code: 'target-owner' });
      }
      // Blocking an admin takes whoever could revoke that role.
      if (type === 'chat-blocks.add' && grantsTouchedByBlock(roles, identity, scope)
        .some(entry => chatRoleIncludes(entry.role, 'admin') && !allows(entry.level, entry.key))) {
        throw new FeatureRpcError(403, '对方是管理员；拉黑需要其 admin 角色所在范围的 iam.manage 权限', { code: 'target-admin' });
      }
      const status = type === 'chat-blocks.add'
        ? await blocks.block({ ...target, ...(context.actor ? { blockedBy: context.actor } : {}) }) : await blocks.unblock(target);
      data = Object.freeze({ status });
      if (status === 'saved') context.publishEvent?.('chat-blocks:updated', { level, key: scope });
    }
    return { status: 200, body: { success: true, data, type, requestId: message.requestId } };
  } catch (error) {
    // The route answers 503 `database_busy`.
    if (isDatabaseBusyError(error)) throw error;
    if (error instanceof ChatBlockStorageUnavailableError) {
      return { status: 503, body: { success: false, code: error.code, error: error.message, type, requestId: message.requestId } };
    }
    const known = error instanceof FeatureRpcError ? error : undefined;
    return { status: known?.status ?? 500, body: { success: false, ...(known?.extra ?? {}), error: known?.message ?? '黑名单操作失败', type, requestId: message.requestId } };
  }
}
