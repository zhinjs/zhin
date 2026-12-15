import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { allNodes, createHookEnv, textOf } from '../../tests/hook-harness.js';

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

describe('AdapterWorkbenchShell', () => {
  it('renders slim 1-row topbar, hides alert when healthy, and renders 2-column account grid + extraSlot', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const CardComp = mod.AdapterAccountCard as (...args: unknown[]) => unknown;

    const cardEl = CardComp({
      name: 'github-main',
      subtitle: 'zhin-bot[bot] · App #42',
      avatarUrl: 'https://github.com/zhin-bot.png',
      state: 'online',
      enabled: true,
      onToggleEnabled: vi.fn(),
      metrics: [
        { label: '监听仓库', value: 12 },
        { label: '订阅规则', value: 4 },
        { label: '空指标', value: '—' },
      ],
      footerMeta: 'Webhook HMAC 已启用 · github.com',
      primaryAction: { label: '进入聊天', onClick: vi.fn() },
      menuItems: [
        { key: 'edit', label: '编辑凭据', onSelect: vi.fn() },
        { key: 'delete', label: '删除账号', variant: 'danger', onSelect: vi.fn() },
      ],
    });

    const tree = Shell({
      title: 'GitHub',
      statusSummary: '1 / 1 在线',
      onAdd: vi.fn(),
      onRefresh: vi.fn(),
      alert: null,
      extraSlot: { type: 'div', props: { 'data-testid': 'extra-wall', children: '仓库订阅墙' } },
      children: cardEl,
    });

    const nodes = allNodes(tree);
    const fullText = textOf(tree);

    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-workbench-topbar')).toBe(true);
    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-workbench-alert')).toBe(false);
    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-account-grid')).toBe(true);
    expect(nodes.some((n) => n.type === 'img' && n.props?.referrerPolicy === 'no-referrer')).toBe(true);
    expect(fullText).toContain('GitHub');
    expect(fullText).toContain('1 / 1 在线');
    expect(fullText).toContain('添加账号');
    expect(fullText).toContain('监听仓库');
    expect(fullText).toContain('12');
    expect(fullText).not.toContain('空指标');
    expect(fullText).toContain('进入聊天');
    expect(fullText).toContain('仓库订阅墙');
  });

  it('renders conditional alert strip, verify/error/stopped card states, and empty guide', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const CardComp = mod.AdapterAccountCard as (...args: unknown[]) => unknown;
    const EmptyGuide = mod.AdapterEmptyGuide as (...args: unknown[]) => unknown;

    const tree = Shell({
      title: 'ICQQ',
      statusSummary: '0 在线 · 2 待处理',
      alert: {
        tone: 'warning',
        message: '有 1 个 QQ 账号需要扫码验证',
        actionLabel: '立即验证',
        onAction: vi.fn(),
      },
      children: [
        CardComp({
          name: 'QQ-1',
          state: 'verify',
          verifyMessage: '需要完成滑块验证',
          primaryAction: { label: '立即验证', onClick: vi.fn(), variant: 'primary' },
        }),
        CardComp({
          name: 'QQ-2',
          state: 'error',
          errorMessage: '签名服务超时',
          primaryAction: { label: '重试', onClick: vi.fn(), variant: 'primary' },
          secondaryAction: { label: '修改凭据', onClick: vi.fn(), variant: 'soft' },
        }),
        CardComp({
          name: 'QQ-3',
          state: 'stopped',
          primaryAction: { label: '启动账号', onClick: vi.fn(), variant: 'primary' },
        }),
      ],
    });

    const nodes = allNodes(tree);
    const fullText = textOf(tree);

    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-workbench-alert')).toBe(true);
    expect(fullText).toContain('有 1 个 QQ 账号需要扫码验证');
    expect(fullText).toContain('需要完成滑块验证');
    expect(fullText).toContain('签名服务超时');
    expect(fullText).toContain('修改凭据');
    expect(fullText).toContain('启动账号');

    const emptyTree = Shell({
      title: 'Slack',
      isEmpty: true,
      emptyGuide: EmptyGuide({
        title: '尚未接入 Slack 应用',
        description: '支持 Socket Mode 与 HTTP Events API',
        actionLabel: '添加 Slack 应用',
        onAction: vi.fn(),
      }),
    });
    const emptyNodes = allNodes(emptyTree);
    const emptyText = textOf(emptyTree);

    expect(emptyNodes.some((n) => n.props?.['data-slot'] === 'adapter-empty-guide')).toBe(true);
    expect(emptyNodes.some((n) => n.props?.['data-slot'] === 'adapter-account-grid')).toBe(false);
    expect(emptyText).toContain('尚未接入 Slack 应用');
  });
});
