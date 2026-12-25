import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { messages as t } from '../../src/i18n.js';
import { handleJoinRequestDecision, resolveEndpointManagement } from '../../src/join-request.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

function parseRejectArgs(args: readonly string[]): { shortId?: number; reason?: string } {
  if (args.length === 0) return {};
  const first = args[0]?.trim() ?? '';
  const cleaned = first.replace(/^#/, '');
  if (/^\d+$/.test(cleaned)) {
    const value = Number(cleaned);
    const reason = args.slice(1).join(' ').trim();
    return {
      ...(Number.isSafeInteger(value) && value > 0 ? { shortId: value } : {}),
      ...(reason ? { reason } : {}),
    };
  }
  const reason = args.join(' ').trim();
  return reason ? { reason } : {};
}

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '拒绝本群待审批的加群申请（群主/管理员可用）',
  descriptionI18n: { en: 'Reject a pending group join request (group owner/admin only)' },
  alias: ['join reject', '拒绝入群', '入群拒绝'],
  preferredAliasI18n: { 'zh-CN': '拒绝入群', en: 'join reject' },
  menu: 'detail',
  execute(context) {
    const { input, args, config, has, use, owner, locale, signal } = context;
    if (!input) return t(locale)('joinRequestGroupOnly');
    const effective = groupSuiteConfigFor({ config, has, use }, input);
    const runtime = resolveGroupSuiteRuntime({ owner, use });
    const { shortId, reason } = parseRejectArgs(args);
    return handleJoinRequestDecision(
      input,
      { approve: false, shortId, reason, locale, signal },
      {
        store: runtime.joinRequests,
        managementFor: (endpointId, sig) => resolveEndpointManagement(context, endpointId, sig),
        ttlMs: effective.joinRequestTtlMs,
      },
    );
  },
});
