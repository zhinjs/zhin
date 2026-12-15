import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConsoleUiI18nProvider,
  PageChromeProvider,
  createPageChromeStore,
} from '@zhin.js/console-ui';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import WeixinIlinkPage, { meta as weixinIlinkPageMeta } from '../pages/index/index.js';
import { WEIXIN_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { validateWeixinForm } from '../pages/index/WeixinAccountForm.js';
import {
  mergeWeixinAccounts,
  normalizeWeixinDrift,
  normalizeWeixinStatus,
  sortWeixinAccountsForRail,
  testWeixinEndpoint,
} from '../pages/index/rpc.js';

const consoleUiRequire = createRequire(
  path.resolve(import.meta.dirname, '../../../../packages/console/ui/package.json'),
);
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = consoleUiRequire('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

/**
 * Strips `<style>...</style>` blocks with linear index scanning so tests inspect
 * visible markup without using `<style...>` regular expressions.
 */
function stripStyleBlocks(html: string): string {
  const parts: string[] = [];
  let cursor = 0;
  const lower = html.toLowerCase();
  while (cursor < html.length) {
    const start = lower.indexOf('<style', cursor);
    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }
    if (start > cursor) {
      parts.push(html.slice(cursor, start));
    }
    const closeStart = lower.indexOf('</style>', start);
    if (closeStart === -1) break;
    cursor = closeStart + '</style>'.length;
  }
  return parts.join('');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('weixin-ilink console workbench UI', () => {
  it('uses @zhin.js/console-ui primitives without native HTML controls or missing .js relative imports', () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = fs.readdirSync(pageDir).filter((file) => /\.(?:ts|tsx)$/u.test(file));
    expect(files).toContain('index.tsx');
    expect(files).not.toContain('index.ts');

    const iconsSource = fs.readFileSync(path.join(pageDir, 'icons.tsx'), 'utf8');
    expect(iconsSource).toContain('strokeWidth={strokeWidth}');

    const forbiddenNative = /<(?:button|input|select|textarea|table|dialog)\b/u;
    const offScaleSpacing = /\b(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y)-0\.5\b/u;
    const relativeImport = /from\s+['"](\.[^'"]+)['"]/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(forbiddenNative.test(content), `${file} contains a forbidden native HTML control`).toBe(false);
      expect(offScaleSpacing.test(content), `${file} contains forbidden 0.5 spacing`).toBe(false);
      for (const match of content.matchAll(relativeImport)) {
        expect(match[1]?.endsWith('.js'), `${file} relative import "${match[1]}" must use .js`).toBe(true);
      }
    }
  });

  it('implements the QR-stage Master-Detail workbench architecture and passes static UI rules 1-6', () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const workbenchSource = fs.readFileSync(path.join(pageDir, 'WeixinIlinkWorkbench.tsx'), 'utf8');
    const formSource = fs.readFileSync(path.join(pageDir, 'WeixinAccountForm.tsx'), 'utf8');
    const stylesSource = fs.readFileSync(path.join(pageDir, 'styles.ts'), 'utf8');
    const rpcSource = fs.readFileSync(path.join(pageDir, 'rpc.ts'), 'utf8');

    // Workbench primitives wired across the workspace
    expect(workbenchSource).toContain('WorkbenchHero');
    expect(workbenchSource).toContain('tone="emerald"');
    expect(workbenchSource).toContain('MasterDetailWorkbench');
    expect(workbenchSource).toContain('BotRailItem');
    expect(workbenchSource).toContain('QrStageCard');
    expect(workbenchSource).toContain('ConfirmDialog');
    expect(workbenchSource).not.toContain('StatGrid');
    expect(formSource).toContain('WorkbenchDrawer');
    expect(formSource).toContain('size="wide"');
    expect(formSource).toContain('<Alert variant="destructive">');

    // Operational RPC capabilities & chat deep-link preserved
    expect(rpcSource).toContain("'endpoint.test'");
    expect(workbenchSource).toContain("'endpoint-drift'");
    expect(workbenchSource).toContain("'endpoint-import'");
    expect(workbenchSource).toContain("'endpoint-writeback'");
    expect(workbenchSource).toContain('/scope/weixin-ilink/');

    // Metadata contract: requiredPermissions, no section, keywords exclude title
    expect(weixinIlinkPageMeta.requiredPermissions).toEqual(['weixin-ilink:read']);
    expect((weixinIlinkPageMeta as { section?: unknown }).section).toBeUndefined();
    const keywords = weixinIlinkPageMeta.keywords;
    expect(Boolean(keywords) && !(keywords instanceof Array)).toBe(true);
    if (keywords && !(keywords instanceof Array)) {
      expect(keywords['zh-CN']).not.toContain(weixinIlinkPageMeta.title);
      expect(keywords.en).not.toContain('Weixin iLink');
    }

    // Static rules 1-6 must pass cleanly with zero findings or directive errors
    const report = checkPluginPageUi(path.resolve(import.meta.dirname, '..'));
    expect(report.findings).toEqual([]);
    expect(report.directiveProblems).toEqual([]);

    // No raw pixel spacing or font sizing in styles.ts
    expect(stylesSource).not.toMatch(/\b(?:padding|gap|border-radius|font-size)\s*:\s*\d+px/u);
  });

  it('normalizes empty/null payloads safely, orders pending QR items first, and probes via endpoint.test', async () => {
    const emptyStatus = normalizeWeixinStatus(null);
    expect(emptyStatus.adapterKey).toBe('weixin-ilink');
    expect(emptyStatus.configured).toEqual([]);
    expect(emptyStatus.runtimeEndpoints).toEqual([]);
    expect(emptyStatus.qr.state).toBe('idle');

    expect(normalizeWeixinStatus({}).configured).toEqual([]);
    expect(normalizeWeixinDrift(null)).toEqual({
      inSync: true,
      canImport: false,
      canWriteback: false,
      entries: [],
    });
    expect(normalizeWeixinDrift({})).toEqual({
      inSync: true,
      canImport: false,
      canWriteback: false,
      entries: [],
    });

    const drift = normalizeWeixinDrift({
      inSync: false,
      configPath: 'zhin.config.yml',
      canImport: true,
      canWriteback: true,
      entries: [
        { id: 'bot-a', kind: 'changed', fields: ['logLevel', 'commandPrefix'] },
        { id: '', kind: 'changed' },
      ],
    });
    expect(drift).toEqual({
      inSync: false,
      configPath: 'zhin.config.yml',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'bot-a', kind: 'changed', fields: ['logLevel', 'commandPrefix'] }],
    });

    const merged = mergeWeixinAccounts(
      normalizeWeixinStatus({
        configured: [
          { id: 'offline-bot', instanceId: 'inst-offline', values: { logLevel: 'warn' } },
          { id: 'pending-bot', instanceId: 'inst-pending', values: { logLevel: 'info' } },
          { id: 'online-bot', instanceId: 'inst-online', values: { logLevel: 'info' } },
        ],
        runtime: {
          adapterId: 'weixin-ilink',
          generation: 3,
          revision: 2,
          needsMigration: false,
          canManage: true,
          canMigrate: false,
          canUpdate: true,
          canReplace: true,
          mutableFields: ['logLevel'],
          identityFields: ['id'],
          endpoints: [
            { instanceId: 'inst-offline', canonicalId: 'offline-bot', endpointId: 'offline-bot', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
            { instanceId: 'inst-pending', canonicalId: 'pending-bot', endpointId: 'pending-bot', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: false },
            { instanceId: 'inst-online', canonicalId: 'online-bot', endpointId: 'online-bot', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
          ],
        },
      }),
      {},
      [
        { adapter: 'weixin-ilink', name: 'online-bot', endpoint: { adapter: 'weixin-ilink', id: 'online-bot' }, connected: true } as never,
      ],
      [
        { id: 'flow-1', revision: 1, adapter: 'weixin-ilink', endpointKey: 'pending-bot', state: 'active', currentStep: 'scan', steps: [] } as never,
      ],
    );

    const ordered = sortWeixinAccountsForRail(merged, 'inst-pending', true);
    expect(ordered.map((account) => account.id)).toEqual(['pending-bot', 'online-bot', 'offline-bot']);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: { ok: true, status: 'online', message: 'Connected' },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const probeResult = await testWeixinEndpoint('online-bot');
    expect(probeResult).toEqual({ ok: true, status: 'online', message: 'Connected' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const callArgs = fetchMock.mock.calls[0] as unknown[] | undefined;
    const init = (callArgs?.[1] ?? {}) as RequestInit;
    const payload = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    expect(payload.type).toBe('endpoint.test');
    expect(payload.adapter).toBe('weixin-ilink');
    expect(payload.endpointKey).toBe('online-bot');
  });

  it('renders empty workbench SSR markup safely without throwing and exposes hero, status, and metrics text', () => {
    const store = createPageChromeStore();
    const markup = renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(
          PageChromeProvider,
          { store },
          React.createElement(WeixinIlinkPage),
        ),
      ),
    );
    const visibleHtml = stripStyleBlocks(markup);
    expect(visibleHtml).toContain('data-slot="workbench-hero"');
    expect(visibleHtml).toContain('data-tone="emerald"');
    expect(visibleHtml).toContain('微信 iLink 扫码工作台');
    expect(visibleHtml).toContain('等待接入微信号');
    expect(visibleHtml).toContain('在线账号');
    expect(visibleHtml).toContain('活跃轮询');
    expect(visibleHtml).toContain('正在加载微信 iLink 运维状态…');
  });

  it('allows empty botToken in add, edit, and replace modes so QR login onboarding works', () => {
    const baseValues = {
      id: 'wx-qr-1',
      botToken: '',
      botAgent: 'clawbot',
      baseUrl: 'https://ilinkai.weixin.qq.com',
      cdnBaseUrl: '',
      longPollTimeoutMs: '35000',
      logLevel: 'warn' as const,
      prefixMode: 'inherit' as const,
      commandPrefix: '',
    };
    expect(validateWeixinForm(baseValues, 'add', WEIXIN_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(validateWeixinForm(baseValues, 'edit', WEIXIN_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(validateWeixinForm(baseValues, 'replace', WEIXIN_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(validateWeixinForm({ ...baseValues, id: '  ' }, 'add', WEIXIN_WORKBENCH_MESSAGES['zh-CN'])).toBe(
      WEIXIN_WORKBENCH_MESSAGES['zh-CN'].validationIdRequired,
    );
  });
});
