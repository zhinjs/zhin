import { createElement } from 'react';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allNodes, createHookEnv, textOf } from '../../tests/hook-harness.js';

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

function stubBrowserUrl(pathname: string, search: string, hash = '') {
  const replaceState = vi.fn((_state: unknown, _title: string, nextUrl?: string | URL | null) => {
    if (typeof nextUrl === 'string') {
      const parsed = new URL(nextUrl, 'http://localhost');
      loc.pathname = parsed.pathname;
      loc.search = parsed.search;
      loc.hash = parsed.hash;
    }
  });
  const loc = { pathname, search, hash };
  vi.stubGlobal('window', {
    location: loc,
    history: { state: { from: 'test' }, replaceState },
  });
  return { loc, replaceState };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AdapterWorkbenchShell', () => {
  it('defaults to embedded compact toolbar without duplicate h1, icon, or refresh button, and renders account grid + extraSlot', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const cardEnv = createHookEnv();
    const cardMod = cardEnv.load(file('./AdapterWorkbenchShell.tsx'));
    const CardComp = cardMod.AdapterAccountCard as (...args: unknown[]) => unknown;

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

    const tree = env.mount(() =>
      Shell({
        icon: { type: 'svg', props: { 'data-testid': 'platform-icon' } },
        title: 'GitHub',
        statusSummary: '1 / 1 在线',
        onAdd: vi.fn(),
        onRefresh: vi.fn(),
        refreshLabel: '刷新账号',
        alert: null,
        extraSlot: { type: 'div', props: { 'data-testid': 'extra-wall', children: '仓库订阅墙' } },
        children: cardEl,
      }),
    );

    const nodes = allNodes(tree);
    const fullText = textOf(tree);

    const topbar = nodes.find((n) => n.props?.['data-slot'] === 'adapter-workbench-topbar');
    expect(topbar).toBeDefined();
    expect(topbar?.type).toBe('div');
    expect(topbar?.props?.['data-embedded']).toBe('true');
    expect(nodes.some((n) => n.type === 'h1')).toBe(false);
    expect(nodes.some((n) => n.props?.['data-testid'] === 'platform-icon')).toBe(false);
    expect(nodes.some((n) => n.props?.['aria-label'] === '刷新账号')).toBe(false);
    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-workbench-alert')).toBe(false);
    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-account-grid')).toBe(true);
    expect(nodes.some((n) => n.type === 'img' && n.props?.referrerPolicy === 'no-referrer')).toBe(true);
    expect(fullText).toContain('1 / 1 在线');
    expect(fullText).toContain('添加账号');
    expect(fullText).toContain('监听仓库');
    expect(fullText).toContain('12');
    expect(fullText).not.toContain('空指标');
    expect(fullText).toContain('进入聊天');
    expect(fullText).toContain('仓库订阅墙');
  });

  it('renders full standalone header with h1, icon, and refresh button when embedded is false', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;

    const tree = env.mount(() =>
      Shell({
        embedded: false,
        icon: { type: 'svg', props: { 'data-testid': 'platform-icon' } },
        title: 'GitHub',
        statusSummary: '1 / 1 在线',
        onAdd: vi.fn(),
        onRefresh: vi.fn(),
        refreshLabel: '刷新账号',
      }),
    );

    const nodes = allNodes(tree);
    const fullText = textOf(tree);

    const topbar = nodes.find((n) => n.props?.['data-slot'] === 'adapter-workbench-topbar');
    expect(topbar?.type).toBe('header');
    expect(topbar?.props?.['data-embedded']).toBe('false');
    expect(nodes.some((n) => n.type === 'h1')).toBe(true);
    expect(nodes.some((n) => n.props?.['data-testid'] === 'platform-icon')).toBe(true);
    expect(nodes.some((n) => n.props?.['aria-label'] === '刷新账号')).toBe(true);
    expect(fullText).toContain('GitHub');
    expect(fullText).toContain('1 / 1 在线');
  });

  it('renders conditional alert strip, verify/error/stopped card states, and empty guide', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const cardEnv = createHookEnv();
    const cardMod = cardEnv.load(file('./AdapterWorkbenchShell.tsx'));
    const CardComp = cardMod.AdapterAccountCard as (...args: unknown[]) => unknown;

    const card1 = cardEnv.mount(() =>
      CardComp({
        name: 'QQ-1',
        state: 'verify',
        verifyMessage: '需要完成滑块验证',
        primaryAction: { label: '立即验证', onClick: vi.fn(), variant: 'primary' },
      }),
    );
    const card2 = cardEnv.mount(() =>
      CardComp({
        name: 'QQ-2',
        state: 'error',
        errorMessage: '签名服务超时',
        primaryAction: { label: '重试', onClick: vi.fn(), variant: 'primary' },
        secondaryAction: { label: '修改凭据', onClick: vi.fn(), variant: 'soft' },
      }),
    );
    const card3 = cardEnv.mount(() =>
      CardComp({
        name: 'QQ-3',
        state: 'stopped',
        primaryAction: { label: '启动账号', onClick: vi.fn(), variant: 'primary' },
      }),
    );

    const tree = env.mount(() =>
      Shell({
        title: 'ICQQ',
        statusSummary: '0 在线 · 2 待处理',
        alert: {
          tone: 'warning',
          message: '有 1 个 QQ 账号需要扫码验证',
          actionLabel: '立即验证',
          onAction: vi.fn(),
        },
        children: [card1, card2, card3],
      }),
    );

    const nodes = allNodes(tree);
    const fullText = textOf(tree);

    expect(nodes.some((n) => n.props?.['data-slot'] === 'adapter-workbench-alert')).toBe(true);
    expect(fullText).toContain('有 1 个 QQ 账号需要扫码验证');
    expect(fullText).toContain('需要完成滑块验证');
    expect(fullText).toContain('签名服务超时');
    expect(fullText).toContain('修改凭据');
    expect(fullText).toContain('启动账号');

    const emptyEnv = createHookEnv();
    const emptyMod = emptyEnv.load(file('./AdapterWorkbenchShell.tsx'));
    const EmptyShell = emptyMod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const EmptyGuideComp = emptyMod.AdapterEmptyGuide as (...args: unknown[]) => unknown;
    const emptyTree = emptyEnv.mount(() =>
      EmptyShell({
        title: 'Slack',
        isEmpty: true,
        emptyGuide: EmptyGuideComp({
          title: '尚未接入 Slack 应用',
          description: '支持 Socket Mode 与 HTTP Events API',
          actionLabel: '添加 Slack 应用',
          onAction: vi.fn(),
        }),
      }),
    );
    const emptyNodes = allNodes(emptyTree);
    const emptyText = textOf(emptyTree);

    expect(emptyNodes.some((n) => n.props?.['data-slot'] === 'adapter-empty-guide')).toBe(true);
    expect(emptyNodes.some((n) => n.props?.['data-slot'] === 'adapter-account-grid')).toBe(false);
    expect(emptyText).toContain('尚未接入 Slack 应用');
  });

  it('auto-triggers matching AdapterAccountCard edit handler from ?edit=<id> and cleans URL once', () => {
    const { loc, replaceState } = stubBrowserUrl('/scope/icqq', '?edit=1659488338&tab=accounts', '#top');
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const AdapterAccountCard = mod.AdapterAccountCard as (...args: unknown[]) => unknown;

    const onEditMatched = vi.fn();
    const onEditOther = vi.fn();
    let loaded = false;

    env.mount(() =>
      Shell({
        title: 'ICQQ',
        children: loaded
          ? [
              createElement(AdapterAccountCard as never, {
                key: '8596238',
                name: 'Bot A',
                subtitle: '8596238',
                state: 'online',
                menuItems: [{ key: 'edit', label: '编辑配置', onSelect: onEditOther }],
              }),
              createElement(AdapterAccountCard as never, {
                key: '1659488338',
                name: 'Bot B',
                subtitle: '1659488338',
                state: 'online',
                menuItems: [{ key: 'edit', label: '编辑配置', onSelect: onEditMatched }],
              }),
            ]
          : [],
      }),
    );

    // Still loading: nothing fired and URL untouched
    expect(onEditMatched).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(loc.search).toBe('?edit=1659488338&tab=accounts');

    // Accounts arrive on re-render: matches key/subtitle and cleans ?edit= while preserving other params & hash
    loaded = true;
    env.rerender();

    expect(onEditMatched).toHaveBeenCalledTimes(1);
    expect(onEditOther).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith({ from: 'test' }, '', '/scope/icqq?tab=accounts#top');
    expect(loc.search).toBe('?tab=accounts');

    // Subsequent re-renders must not re-fire
    env.rerender();
    expect(onEditMatched).toHaveBeenCalledTimes(1);
  });

  it('supports direct AdapterAccountCard onEdit prop and explicit onEditById callback', () => {
    const { replaceState } = stubBrowserUrl('/scope/github', '?edit=gh-main');
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell = mod.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    const AdapterAccountCard = mod.AdapterAccountCard as (...args: unknown[]) => unknown;

    const directEdit = vi.fn();
    env.mount(() =>
      Shell({
        title: 'GitHub',
        children: createElement(AdapterAccountCard as never, {
          key: 'inst-1',
          name: 'gh-main',
          state: 'online',
          onEdit: directEdit,
        }),
      }),
    );

    expect(directEdit).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith({ from: 'test' }, '', '/scope/github');

    // Test explicit onEditById returning false (deferred) then true (handled)
    const { replaceState: replaceState2 } = stubBrowserUrl('/scope/slack', '?edit=slack-prod');
    const env2 = createHookEnv();
    const mod2 = env2.load(file('./AdapterWorkbenchShell.tsx'));
    const Shell2 = mod2.AdapterWorkbenchShell as (...args: unknown[]) => unknown;
    let ready = false;
    const onEditById = vi.fn(() => ready);

    env2.mount(() =>
      Shell2({
        title: 'Slack',
        onEditById,
      }),
    );

    expect(onEditById).toHaveBeenCalledTimes(1);
    expect(onEditById).toHaveBeenCalledWith('slack-prod');
    expect(replaceState2).not.toHaveBeenCalled();

    ready = true;
    env2.rerender();
    expect(onEditById).toHaveBeenCalledTimes(1); // deps unchanged unless children/editQuery/onEditById change
  });

  it('renders AdapterAccountCard avatar with explicit inline 40x40 dimensions and no Tailwind v3.4 size-* classes', () => {
    const env = createHookEnv();
    const mod = env.load(file('./AdapterWorkbenchShell.tsx'));
    const CardComp = mod.AdapterAccountCard as (...args: unknown[]) => unknown;

    const tree = env.mount(() =>
      CardComp({
        name: 'ICQQ Bot',
        subtitle: '1659488338',
        avatarUrl: 'https://q1.qlogo.cn/g?b=qq&nk=1659488338&s=640',
        state: 'online',
        selected: true,
      }),
    );

    const nodes = allNodes(tree);
    const img = nodes.find((n) => n.type === 'img');
    expect(img).toBeDefined();
    expect(img?.props?.style).toMatchObject({
      width: 40,
      height: 40,
      objectFit: 'cover',
      borderRadius: '9999px',
      display: 'block',
    });

    const card = nodes.find((n) => n.props?.['data-slot'] === 'adapter-account-card');
    expect(card?.props?.style).toMatchObject({
      boxShadow: '0 0 0 2px hsl(var(--console-primary) / 0.25)',
    });

    const statusDot = nodes.find(
      (n) => n.type === 'span' && n.props?.['aria-hidden'] === 'true' && typeof n.props?.style === 'object',
    );
    expect(statusDot?.props?.style).toMatchObject({
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 12,
      height: 12,
    });

    const allClassNames = nodes
      .map((n) => (typeof n.props?.className === 'string' ? n.props.className : ''))
      .join(' ');
    expect(allClassNames).not.toMatch(/\bsize-10\b/);
    expect(allClassNames).not.toMatch(/\bsize-3\b/);
    expect(allClassNames).not.toMatch(/\bring-2\b/);
  });
});
