import { definePage } from '@zhin.js/console-contract';
import GithubWorkbench, { type GithubWorkbenchPageProps } from './GithubWorkbench.js';

export const meta = definePage({
  title: 'GitHub',
  titleI18n: { en: 'GitHub' },
  icon: 'Github',
  order: 63,
  requiredPermissions: ['github:read'],
  keywords: {
    'zh-CN': ['Webhook', 'GitHub App', 'Installations', '仓库订阅', 'OAuth', 'Issue', 'PR'],
    en: ['webhook', 'github app', 'installations', 'subscriptions', 'oauth', 'issues', 'pull requests'],
  },
  fullWidth: true,
});

/**
 * GitHub 专属 Bot 运维工作台（`pages/index/index.tsx` → `/github`）。
 * 完整接管 GitHub App 配置与验证、Installations 同步、跨群订阅与 Webhook 诊断。
 */
export default function GithubWorkbenchPage(props: GithubWorkbenchPageProps) {
  return <GithubWorkbench {...props} />;
}
