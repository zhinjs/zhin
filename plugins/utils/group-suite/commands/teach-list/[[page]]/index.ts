import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../../src/config.js';
import { teachList } from '../../../src/teach-lib.js';
import { resolveGroupSuiteRuntime } from '../../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  alias: ['问答列表'],
  preferredAliasI18n: { 'zh-CN': '问答列表' },
  menu: 'detail',
  description: '查看本群教过的问答（整句话一样才回复）', descriptionI18n: { en: "List teach Q&A pairs (whole-message match; keyword replies are in keyword-list)" },
  params: { page: { type: 'number', default: 1 } },
  execute({ config, input, params, owner, use, has, locale }) {
    const page = Number(params.page ?? 1);
    return teachList({ ...input, locale }, groupSuiteConfigFor({ config, has, use }, input), page, resolveGroupSuiteRuntime({ owner, use }));
  },
});
