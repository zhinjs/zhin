import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import {
  Badge,
  BotRailItem,
  Button,
  MasterDetailWorkbench,
  PipelineFlow,
  QrStageCard,
  WorkbenchDrawer,
  WorkbenchHero,
} from '../client/index.js';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const workbenchCss = readFileSync(join(packageRoot, 'client/styles/workbench.css'), 'utf8');
const workbenchTsx = readFileSync(join(packageRoot, 'client/components/workbench.tsx'), 'utf8');
const stylesCss = readFileSync(join(packageRoot, 'client/styles/styles.css'), 'utf8');
const tokensCss = readFileSync(join(packageRoot, 'client/styles/generated/tokens.css'), 'utf8');

const render = (node: Parameters<typeof renderToString>[0]) => renderToString(node);

describe('WorkbenchHero', () => {
  it('renders frosted hero header, status pill, actions and compact tabular metrics bar', () => {
    const html = render(
      h(WorkbenchHero, {
        icon: h('span', { 'data-testid': 'hero-icon' }, 'Bot'),
        title: 'ICQQ 协议工作台',
        subtitle: '多实例扫码、滑块挑战与签名通道监控',
        status: { label: '运行中', tone: 'online', pulse: true },
        badges: h(Badge, { variant: 'success' }, 'v1.12'),
        actions: h(Button, { variant: 'primary', size: 'sm' }, '新增账号'),
        tone: 'cyan',
        metrics: [
          { label: '在线实例', value: 3, hint: '共 4 个', tone: 'success' },
          { label: '待处理挑战', value: 1, tone: 'warning' },
          { label: '今日消息', value: '1,284', tone: 'primary' },
          { label: '异常数', value: 0, tone: 'danger' },
        ],
      }),
    );

    expect(html).toContain('data-slot="workbench-hero"');
    expect(html).toContain('data-tone="cyan"');
    expect(html).toContain('ICQQ 协议工作台');
    expect(html).toContain('多实例扫码、滑块挑战与签名通道监控');
    expect(html).toContain('data-slot="workbench-status"');
    expect(html).toContain('data-tone="online"');
    expect(html).toContain('data-pulse="true"');
    expect(html).toContain('新增账号');
    expect(html).toContain('data-slot="workbench-metrics"');
    expect(html).toContain('1,284');
    expect(html).toContain('共 4 个');
  });

  it('supports all hero tones and omits metrics strip when metrics are empty', () => {
    for (const tone of ['cyan', 'emerald', 'indigo', 'amber', 'neutral'] as const) {
      const html = render(h(WorkbenchHero, { title: tone, tone, metrics: [] }));
      expect(html).toContain(`data-tone="${tone}"`);
      expect(html).not.toContain('data-slot="workbench-metrics"');
    }
  });

  it('handles empty {} and malformed props without crashing', () => {
    const empty = render(h(WorkbenchHero, {} as never));
    expect(empty).toContain('data-slot="workbench-hero"');
    expect(empty).toContain('data-tone="cyan"');
    expect(empty).not.toContain('console-wb-hero-main');

    const actionsOnly = render(h(WorkbenchHero, { actions: h(Button, { size: 'sm' }, '仅操作') }));
    expect(actionsOnly).toContain('console-wb-hero-actions');
    expect(actionsOnly).toContain('仅操作');

    for (const tone of ['online', 'warning', 'danger', 'idle'] as const) {
      const statusHtml = render(
        h(WorkbenchHero, {
          title: tone,
          status: { label: tone, tone, pulse: tone === 'online' },
        }),
      );
      expect(statusHtml).toContain(`data-tone="${tone}"`);
    }

    const malformed = render(
      h(WorkbenchHero, {
        title: null,
        status: {} as never,
        metrics: [null as never, { label: 'A', value: '1', tone: 'invalid' as never }],
        tone: 'invalid' as never,
      }),
    );
    expect(malformed).toContain('data-tone="cyan"');
    expect(malformed).toContain('data-tone="default"');
    expect(malformed).not.toContain('data-slot="workbench-status"');
  });
});

describe('MasterDetailWorkbench', () => {
  it('renders sticky rail slots, stage, and railWidth variants inside a console container', () => {
    for (const railWidth of ['compact', 'default', 'wide'] as const) {
      const html = render(
        h(MasterDetailWorkbench, {
          railWidth,
          railHeader: h('div', null, '账号列表'),
          rail: h('div', null, 'Rail Items'),
          railFooter: h('div', null, '共 2 个实例'),
          stage: h('div', null, 'Main Stage'),
        }),
      );
      expect(html).toContain('data-slot="master-detail-workbench"');
      expect(html).toContain('console-cq');
      expect(html).toContain(`data-rail-width="${railWidth}"`);
      expect(html).toContain('账号列表');
      expect(html).toContain('Rail Items');
      expect(html).toContain('共 2 个实例');
      expect(html).toContain('Main Stage');
    }
  });

  it('handles empty {} props without crashing', () => {
    const empty = render(h(MasterDetailWorkbench, {} as never));
    expect(empty).toContain('data-slot="master-detail-workbench"');
    expect(empty).toContain('data-rail-width="default"');
    expect(empty).toContain('data-slot="workbench-stage"');
    expect(empty).not.toContain('data-slot="workbench-rail"');
  });
});

describe('BotRailItem', () => {
  it('renders avatar, pulsing status dot, monospace subtitle, badgeCount, and sibling actions without nested buttons', () => {
    const html = render(
      h(BotRailItem, {
        icon: h('span', null, 'QQ'),
        title: '主号机器人',
        subtitle: '1659488338 · linux',
        status: { tone: 'online', pulse: true, label: '在线' },
        badge: h(Badge, { variant: 'neutral' }, '主号'),
        actions: h(Button, { size: 'sm', variant: 'ghost' }, '重连'),
        selected: true,
        badgeCount: 120,
        onClick: () => undefined,
      }),
    );

    expect(html).toContain('data-slot="bot-rail-item"');
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('主号机器人');
    expect(html).toContain('1659488338 · linux');
    expect(html).toContain('data-pulse="true"');
    expect(html).toContain('99+');
    expect(html).toContain('重连');
    // Ensure the trigger <button> closes before the sibling actions <button> starts (no nested <button>).
    const firstClose = html.indexOf('</button>');
    const secondOpen = html.indexOf('<button', html.indexOf('<button') + 1);
    expect(firstClose).toBeGreaterThan(-1);
    expect(secondOpen).toBeGreaterThan(firstClose);
  });

  it('renders non-button trigger when onClick is omitted, handles inline dot, avatar precedence, disabled state, and invalid badgeCount', () => {
    const html = render(
      h(BotRailItem, {
        title: '只读实例',
        status: 'warning',
        badgeCount: 0,
      }),
    );
    expect(html).toContain('只读实例');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('data-slot="workbench-count-badge"');
    expect(html).toContain('console-wb-rail-item-inline-dot');

    const withAvatar = render(
      h(BotRailItem, {
        avatar: h('span', null, 'AV'),
        icon: h('span', null, 'IC'),
        title: '禁用实例',
        disabled: true,
        badgeCount: 7,
        onClick: () => undefined,
      }),
    );
    expect(withAvatar).toContain('AV');
    expect(withAvatar).not.toContain('IC');
    expect(withAvatar).toContain('data-disabled="true"');
    expect(withAvatar).toContain('>7<');

    const negativeCount = render(h(BotRailItem, { title: 'X', badgeCount: -3 }));
    expect(negativeCount).not.toContain('data-slot="workbench-count-badge"');
  });

  it('handles empty {} props without crashing', () => {
    const empty = render(h(BotRailItem, {} as never));
    expect(empty).toContain('data-slot="bot-rail-item"');
  });
});

describe('PipelineFlow', () => {
  it('renders pipeline header, steps with statuses, connectors, and inline actions', () => {
    const html = render(
      h(PipelineFlow, {
        title: '协议连接链路',
        description: '从网关握手到签名服务链路状态',
        actions: h(Button, { size: 'sm' }, '自检'),
        steps: [
          {
            id: 'gateway',
            icon: h('span', null, 'G'),
            title: 'Gateway 接入',
            subtitle: 'WS 长连接',
            value: 'wss://gateway.example.com',
            status: 'ready',
          },
          {
            id: 'sign',
            icon: h('span', null, 'S'),
            title: 'Sign 签名节点',
            subtitle: '延迟 18ms',
            value: 'http://127.0.0.1:8080/sign',
            status: 'active',
            action: h(Button, { size: 'sm', variant: 'outline' }, '测速'),
          },
          {
            id: 'webhook',
            title: 'Webhook 回调',
            status: 'warning',
          },
        ],
      }),
    );

    expect(html).toContain('data-slot="pipeline-flow"');
    expect(html).toContain('协议连接链路');
    expect(html).toContain('自检');
    expect(html).toContain('data-status="ready"');
    expect(html).toContain('data-status="active"');
    expect(html).toContain('data-status="warning"');
    expect(html).toContain('wss://gateway.example.com');
    expect(html).toContain('测速');
    // 3 steps -> 2 connectors
    expect(html.match(/console-wb-pipeline-connector/gu)).toHaveLength(2);
  });

  it('handles single step, invalid steps, empty steps and empty {} props without crashing', () => {
    const single = render(
      h(PipelineFlow, {
        steps: [{ id: 'only', title: '单节点', status: 'unknown' as never }],
      }),
    );
    expect(single).toContain('data-status="idle"');
    expect(single).not.toContain('console-wb-pipeline-connector');

    const emptySteps = render(h(PipelineFlow, { title: '链路', description: '无节点', steps: [] }));
    expect(emptySteps).toContain('data-slot="pipeline-flow"');
    expect(emptySteps).toContain('链路');
    expect(emptySteps).not.toContain('console-wb-pipeline-list');

    const empty = render(h(PipelineFlow, {} as never));
    expect(empty).toContain('data-slot="pipeline-flow"');
  });
});

describe('QrStageCard', () => {
  it('renders centered QR stage with viewfinder corners, custom QR content, countdown and actions', () => {
    const html = render(
      h(QrStageCard, {
        title: '微信扫码登录',
        description: '请使用手机微信扫描下方二维码确认授权',
        status: { label: '等待扫码', tone: 'warning', pulse: true },
        qrContent: h('img', { src: 'data:image/png;base64,AAA', alt: '登录二维码' }),
        countdown: '二维码将在 01:45 后过期',
        actions: h(Button, { size: 'sm' }, '刷新二维码'),
        footer: '支持 iPad 协议与 ilink 通道',
      }),
    );

    expect(html).toContain('data-slot="qr-stage-card"');
    expect(html).toContain('微信扫码登录');
    expect(html).toContain('等待扫码');
    expect(html).toContain('data-corner="tl"');
    expect(html).toContain('data-corner="tr"');
    expect(html).toContain('data-corner="bl"');
    expect(html).toContain('data-corner="br"');
    expect(html).toContain('alt="登录二维码"');
    expect(html).toContain('01:45');
    expect(html).toContain('刷新二维码');
    expect(html).toContain('支持 iPad 协议与 ilink 通道');
  });

  it('renders placeholder icon when qrContent is absent and survives empty {}', () => {
    const empty = render(h(QrStageCard, {} as never));
    expect(empty).toContain('data-slot="qr-stage-card"');
    expect(empty).toContain('console-wb-qr-placeholder');
    expect(empty).not.toContain('console-wb-qr-frame');
  });
});

describe('WorkbenchDrawer', () => {
  it('mounts safely with closed, open, wide, and empty {} props', () => {
    expect(() =>
      render(
        h(WorkbenchDrawer, {
          open: false,
          onOpenChange: () => undefined,
          title: '编辑账号',
          description: '修改协议配置与签名地址',
          size: 'wide',
          footer: h(Button, { variant: 'primary' }, '保存'),
          children: h('div', null, '表单内容'),
        }),
      ),
    ).not.toThrow();

    expect(() =>
      render(
        h(WorkbenchDrawer, {
          open: true,
          title: '诊断详情',
          size: 'default',
          children: h('div', null, 'OK'),
        }),
      ),
    ).not.toThrow();

    expect(() => render(h(WorkbenchDrawer, {} as never))).not.toThrow();
  });
});

describe('workbench stylesheet & tokens contract', () => {
  it('is imported by styles.css and follows container-query, token-only, zero-hex, zero-px rules', () => {
    expect(stylesCss).toContain('@import "./workbench.css";');
    expect(workbenchCss).not.toMatch(/@media/u);
    expect(workbenchCss).toMatch(/@container console \(width >= 40rem\)/u);
    expect(workbenchCss).toMatch(/@container console \(width >= 48rem\)/u);
    expect(workbenchCss).toMatch(/@container console \(width < 48rem\)/u);
    expect(workbenchCss).not.toMatch(/#[0-9a-f]{3,8}/iu);

    for (const declaration of workbenchCss.match(
      /(?:gap|padding[a-z-]*|margin[a-z-]*|border-radius|font-size|border-width)\s*:[^;]+;/gu,
    ) ?? []) {
      expect(declaration, declaration).not.toMatch(/\d+px/u);
    }

    const definedTokens = new Set([...tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gu)].map((match) => match[1]));
    for (const source of [workbenchCss, workbenchTsx]) {
      for (const [, name] of source.matchAll(/var\((--[a-z0-9-]+)/gu)) {
        expect(definedTokens.has(name), `${name} must exist in tokens.css`).toBe(true);
      }
    }
  });
});
