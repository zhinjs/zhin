import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { listPendingJoinRequestsText } from '../../src/join-request.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';
import { messages as t } from '../../src/i18n.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '查看本群待审批的加群申请列表',
  descriptionI18n: { en: 'List pending group join requests in this group' },
  alias: ['join requests', '入群申请', '待审入群'],
  preferredAliasI18n: { 'zh-CN': '入群申请', en: 'join requests' },
  menu: 'detail',
  execute({ input, config, has, use, owner, locale }) {
    if (!input || input.conversation.kind !== 'group') return t(locale ?? input?.locale)('joinRequestGroupOnly');
    const effective = groupSuiteConfigFor({ config, has, use }, input);
    const runtime = resolveGroupSuiteRuntime({ owner, use });
    return listPendingJoinRequestsText(
      runtime.joinRequests,
      input.conversation.endpoint.id,
      input.conversation.id,
      locale ?? input.locale,
      effective.joinRequestTtlMs,
    );
  },
});
