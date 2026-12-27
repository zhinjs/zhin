import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { messages as t } from '../../src/i18n.js';
import { handleJoinRequestDecision, resolveEndpointManagement } from '../../src/join-request.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

function parseShortId(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const cleaned = token.trim().replace(/^#/, '');
  if (!/^\d+$/.test(cleaned)) return undefined;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '同意本群待审批的加群申请（群主/管理员可用）',
  descriptionI18n: { en: 'Approve a pending group join request (group owner/admin only)' },
  alias: ['join approve', '同意入群', '批准入群', '入群同意'],
  preferredAliasI18n: { 'zh-CN': '同意入群', en: 'join approve' },
  menu: 'detail',
  execute(context) {
    const { input, args, config, has, use, owner, locale, signal } = context;
    if (!input) return t(locale)('joinRequestGroupOnly');
    const effective = groupSuiteConfigFor({ config, has, use }, input);
    const runtime = resolveGroupSuiteRuntime({ owner, use });
    const shortId = parseShortId(args[0]);
    return handleJoinRequestDecision(
      input,
      { approve: true, shortId, locale, signal },
      {
        store: runtime.joinRequests,
        managementFor: (endpointId, sig) => resolveEndpointManagement(context, endpointId, sig),
        ttlMs: effective.joinRequestTtlMs,
      },
    );
  },
});
