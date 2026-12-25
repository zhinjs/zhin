import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseAgentToolDefinition } from '@zhin.js/tool';
import { PluginConsoleRpcError } from 'zhin.js';
import { SnapshotStore, rootPluginId } from 'zhin.js/plugin-runtime';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import {
  buildModerationConsoleStatus,
  createModerationConsoleRpc,
  MODERATION_READ_PERMISSION,
  MODERATION_WRITE_PERMISSION,
  ModerationEngine,
  moderationEngineToken,
  shouldBypassInbound,
  type ModerationCheckTextResult,
  type ModerationConsoleStatus,
} from '../src/index.js';
import moderationCheckTool from '../skills/content-moderation/tools/moderation_check/index.ts';
import moderationStatusTool from '../skills/content-moderation/tools/moderation_status/index.ts';
import Page, { meta } from '../pages/index/index.js';

const pkgRoot = fs.existsSync(path.join(process.cwd(), 'pages/index/index.tsx'))
  ? process.cwd()
  : path.resolve(process.cwd(), 'plugins/utils/content-moderation');
(globalThis as { React?: typeof React }).React = React;

function createConfiguredEngine(): ModerationEngine {
  const engine = new ModerationEngine();
  engine.configure({
    enabled: true,
    onError: 'open',
    inbound: {
      whitelist: {
        userIds: ['u1', 'u2'],
        conversationIds: ['g1'],
      },
    },
    sources: [
      {
        id: 'local-main',
        type: 'local',
        words: [{ word: 'forbiddenword', severity: 'high' }],
        severity: 'high',
        includeBuiltin: false,
      },
    ],
  });
  return engine;
}

describe('@zhin.js/plugin-content-moderation AI Skill Tools, Console RPC & Page', () => {
  it('exports declarative page metadata and component', () => {
    expect(meta.title).toBe('内容审核');
    expect(meta.titleI18n).toEqual({ en: 'Content Moderation' });
    expect(meta.icon).toBe('ShieldAlert');
    expect(meta.order).toBe(55);
    expect(meta.requiredPermissions).toEqual([MODERATION_READ_PERMISSION]);
    expect(typeof Page).toBe('function');
  });

  it('brands and executes moderation_check and moderation_status tools', async () => {
    expect(parseAgentToolDefinition(moderationCheckTool)).toBe(moderationCheckTool);
    expect(parseAgentToolDefinition(moderationStatusTool)).toBe(moderationStatusTool);
    expect(moderationCheckTool.readOnly).toBe(true);
    expect(moderationStatusTool.readOnly).toBe(true);

    const engine = createConfiguredEngine();
    const ctx = {
      use: <T>(token: unknown): T => (token === moderationEngineToken ? (engine as T) : (undefined as T)),
    } as never;

    const cleanSummary = await moderationCheckTool.execute({ text: 'hello world' }, ctx);
    expect(String(cleanSummary)).toContain('passed');

    const flaggedSummary = await moderationCheckTool.execute({ text: 'contains forbiddenword here' }, ctx);
    expect(String(flaggedSummary)).toContain('flagged');
    expect(String(flaggedSummary)).toContain('high');
    expect(String(flaggedSummary)).toContain('forbiddenword');

    const statusSummary = await moderationStatusTool.execute({}, ctx);
    expect(String(statusSummary)).toContain('enabled');
    expect(String(statusSummary)).toContain('local-main');
    expect(String(statusSummary)).toContain('high');
  });

  it('exposes Console RPC status and checkText dry-run action', async () => {
    const engine = createConfiguredEngine();
    const rpc = createModerationConsoleRpc();

    const statusMethod = rpc.methods.get('status');
    expect(statusMethod).toBeDefined();
    expect(statusMethod?.page).toBe('index');
    expect(statusMethod?.requiredPermissions).toEqual([MODERATION_READ_PERMISSION]);

    const callContext = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root/content-moderation' as never,
        generation: 1,
        operator: true,
        project: () => undefined,
        use: <T>(token: unknown): T => (token === moderationEngineToken ? (engine as T) : (undefined as T)),
      } as never,
    };

    const status = (await statusMethod!.handler({}, callContext)) as unknown as ModerationConsoleStatus;
    expect(status.enabled).toBe(true);
    expect(status.sensitivity).toBe('high');
    expect(status.providersCount).toBe(1);
    expect(status.whitelistCount).toBe(3);
    expect(status.pendingReviewsCount).toBe(0);
    expect(status.providers).toEqual([
      {
        id: 'local-main',
        type: 'local',
        enabled: true,
        onError: 'open',
      },
    ]);

    const checkAction = rpc.methods.get('checkText') ?? rpc.methods.get('check-text');
    expect(checkAction).toBeDefined();
    expect(checkAction?.page).toBe('index');
    expect(checkAction?.requiredPermissions).toEqual([MODERATION_READ_PERMISSION]);

    const allowRes = (await checkAction!.handler({ text: 'safe sample' }, callContext)) as unknown as ModerationCheckTextResult;
    expect(allowRes.passed).toBe(true);
    expect(allowRes.decision).toBe('allow');
    expect(allowRes.severity).toBe('pass');

    const blockRes = (await checkAction!.handler({ text: 'this has forbiddenword' }, callContext)) as unknown as ModerationCheckTextResult;
    expect(blockRes.passed).toBe(false);
    expect(blockRes.decision).toBe('block');
    expect(blockRes.severity).toBe('high');
    expect(blockRes.categories).toContain('local-main:high');
    // #1250: what matched, who flagged it and what the current `actions` config would do.
    expect(blockRes.hits).toEqual(['forbiddenword']);
    expect(blockRes.flaggedSources).toEqual([expect.objectContaining({ sourceId: 'local-main', severity: 'high' })]);
    expect(blockRes.actions.length).toBeGreaterThan(0);
    expect(blockRes.decisionI18n).toEqual({ 'zh-CN': '拦截', en: 'Blocked' });
    expect(blockRes.severityI18n).toEqual({ 'zh-CN': '高', en: 'High' });
    expect(blockRes.actionsI18n?.['zh-CN']).not.toBe('无');
    expect(blockRes.hitsText).toBe('forbiddenword');
    expect(engine.pendingReviewsCount).toBe(0);
    expect(engine.groupReviewQueue.pendingCount).toBe(0);

    await expect(() => checkAction!.handler({ text: '   ' }, callContext)).rejects.toThrow(/Sample text is required/);
  });

  it('supports approve, reject, whitelist-add, and whitelist-remove RPCs on live queue & flagged records', async () => {
    const engine = createConfiguredEngine();
    const root = rootPluginId();
    const resources = new Map<string, unknown>([[moderationEngineToken.id, engine]]);
    const snap = {
      root,
      tree: new Map(),
      config: new Map(),
      capabilities: new Map(),
      resources: new Map([[root, resources as never]]),
      projections: new Map(),
    };
    const snapshots = new SnapshotStore({ ...snap, resources: new Map() });
    snapshots.commit(0, { snapshot: snap, dispose: () => engine.groupReviewQueue.stop() });
    try {
      const rpc = createModerationConsoleRpc();
      const callContext = {
        signal: new AbortController().signal,
        runtime: {
          owner: 'root/content-moderation' as never,
          generation: 1,
          operator: true,
          project: () => undefined,
          use: <T>(token: unknown): T => (token === moderationEngineToken ? (engine as T) : (undefined as T)),
        } as never,
      };

      // 1. Trigger a rule scan hit via apply() -> appears in reviewQueue + stats
      await engine.apply({
        direction: 'inbound',
        extracted: { text: 'msg with forbiddenword', images: [] },
        scanInput: {
          text: 'msg with forbiddenword',
          images: [],
          direction: 'inbound',
          context: {
            adapter: 'sandbox',
            endpoint: 's1',
            conversationKind: 'group',
            conversationId: 'group-99',
            sender: 'user-bad',
          },
        },
        hooks: {},
      });

      // 2. Enqueue a pending group review item
      const recallSpy = vi.fn(async () => {});
      const auditSpy = vi.fn();
      const queued = await engine.groupReviewQueue.enqueue({
        scope: '["sandbox","group-88"]',
        group: 'group-88',
        sender: 'user-pending',
        messageId: 'm-88',
        sentAt: Date.UTC(2026, 11, 10, 8, 0, 0),
        text: 'suspicious group promo',
        signal: new AbortController().signal,
        state: { get: async () => undefined, set: async () => {} } as never,
        completion: { completeText: async () => ({ text: '{"category":"none","evidence":[],"recall":false,"recallReason":""}' }) } as never,
        management: {} as never,
        reply: async () => {},
        recall: recallSpy,
        audit: auditSpy,
      });

      const beforeStatus = (await rpc.methods.get('status')!.handler({}, callContext)) as unknown as ModerationConsoleStatus;
      expect(beforeStatus.pendingReviewsCount).toBe(1);
      expect(beforeStatus.stats?.scanned).toBe(1);
      expect(beforeStatus.stats?.blocked).toBe(1);
      expect(beforeStatus.reviewQueue?.length).toBe(2);

      const pendingItem = beforeStatus.reviewQueue!.find((item) => item.source === 'group-review')!;
      const scannedItem = beforeStatus.reviewQueue!.find((item) => item.source === 'rule-scan')!;

      // Workbench queue only renders Approve/Reject action buttons for live pending group-review items, not rule-scan history.
      const queueHtmlZh = renderToStaticMarkup(React.createElement(Page, { initialData: beforeStatus, locale: 'zh-CN' }));
      expect(queueHtmlZh.match(/通过<\/button>/gu)).toHaveLength(1);
      expect(queueHtmlZh.match(/拦截<\/button>/gu)).toHaveLength(1);
      expect(queueHtmlZh).toContain('动作已执行');
      const queueOnlyRuleScanHtml = renderToStaticMarkup(
        React.createElement(Page, {
          initialData: { ...beforeStatus, reviewQueue: [scannedItem] },
          locale: 'zh-CN',
        }),
      );
      expect(queueOnlyRuleScanHtml).not.toContain('通过</button>');
      expect(queueOnlyRuleScanHtml).not.toContain('拦截</button>');

      // Reject pending item -> invokes recall() + resolves queued.done as true
      const rejectMethod = rpc.methods.get('reject')!;
      expect(rejectMethod.requiredPermissions).toEqual([MODERATION_WRITE_PERMISSION]);
      await rejectMethod.handler({ id: pendingItem.id }, callContext);
      expect(await queued.done).toBe(true);
      expect(recallSpy).toHaveBeenCalledTimes(1);

      // Re-resolving a resolved group-review item returns its actual source ('group-review'), not 'rule-scan'.
      const secondOutcome = await engine.resolveReviewItem(pendingItem.id, 'approve');
      expect(secondOutcome).toEqual({ found: true, source: 'group-review', id: pendingItem.id });

      // Manual recall failure is audited rather than silently swallowed.
      const failingAudit = vi.fn();
      const queuedFail = await engine.groupReviewQueue.enqueue({
        scope: '["sandbox","group-89"]',
        group: 'group-89',
        sender: 'user-fail',
        messageId: 'm-89',
        sentAt: Date.UTC(2026, 11, 10, 8, 1, 0),
        text: 'another suspicious promo',
        signal: new AbortController().signal,
        state: { get: async () => undefined, set: async () => {} } as never,
        completion: { completeText: async () => ({ text: '{"category":"none","evidence":[],"recall":false,"recallReason":""}' }) } as never,
        management: {} as never,
        reply: async () => {},
        recall: async () => { throw new Error('recall API down'); },
        audit: failingAudit,
      });
      const pendingFailId = engine.groupReviewQueue.listPending().find((i) => i.messageId === 'm-89')!.id;
      await rejectMethod.handler({ id: pendingFailId }, callContext);
      expect(await queuedFail.done).toBe(true);
      expect(failingAudit).toHaveBeenCalledWith(expect.objectContaining({
        event: 'group_review_manual_recall_failed',
        messageId: 'm-89',
        error: 'recall API down',
      }));

      // Approve scanned item with addToWhitelist=true -> adds user-bad to runtime whitelist
      const approveMethod = rpc.methods.get('approve')!;
      expect(approveMethod.requiredPermissions).toEqual([MODERATION_WRITE_PERMISSION]);
      const approvedRes = (await approveMethod.handler(
        { id: scannedItem.id, addToWhitelist: true },
        callContext,
      )) as { status: ModerationConsoleStatus };
      expect(approvedRes.status.pendingReviewsCount).toBe(0);
      expect(approvedRes.status.stats?.approved).toBe(2);
      expect(approvedRes.status.stats?.rejected).toBe(2);
      expect(approvedRes.status.whitelist?.userIds.some((w) => w.id === 'user-bad' && w.source === 'runtime')).toBe(true);
      expect(shouldBypassInbound(engine.config, { sender: 'user-bad', conversationId: 'g-other' }, engine.getWhitelistOverlay())).toBe(true);

      // Rule words & severity actions RPCs update status and live dry-run scanning
      const addRuleRes = (await rpc.methods.get('rule-word-add')!.handler(
        { word: 'runtimepromo', severity: 'critical' },
        callContext,
      )) as { ok: boolean; status: ModerationConsoleStatus };
      expect(addRuleRes.ok).toBe(true);
      expect(addRuleRes.status.runtimeWords).toEqual([{ word: 'runtimepromo', severity: 'critical' }]);

      const dryRunRuntime = (await rpc.methods.get('check-text')!.handler(
        { text: 'this includes runtimepromo link' },
        callContext,
      )) as unknown as ModerationCheckTextResult;
      expect(dryRunRuntime.passed).toBe(false);
      expect(dryRunRuntime.severity).toBe('critical');
      expect(dryRunRuntime.hits).toEqual(['runtimepromo']);

      const updateActionsRes = (await rpc.methods.get('rule-actions-update')!.handler(
        { severity: 'low', actions: ['log', 'reply'] },
        callContext,
      )) as { ok: boolean; status: ModerationConsoleStatus };
      expect(updateActionsRes.ok).toBe(true);
      expect(updateActionsRes.status.rules?.actions.low).toEqual(['log', 'reply']);

      const removeRuleRes = (await rpc.methods.get('rule-word-remove')!.handler(
        { word: 'runtimepromo' },
        callContext,
      )) as { ok: boolean; status: ModerationConsoleStatus };
      expect(removeRuleRes.ok).toBe(true);
      expect(removeRuleRes.status.runtimeWords).toBeUndefined();

      // Whitelist add / remove rejects unknown targetType with invalid_input
      await expect(
        Promise.resolve().then(() => rpc.methods.get('whitelist-add')!.handler({ targetType: 'group', targetId: 'g-bad' }, callContext)),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        Promise.resolve().then(() => rpc.methods.get('whitelist-remove')!.handler({ targetType: 'unknown', targetId: 'u1' }, callContext)),
      ).rejects.toBeInstanceOf(PluginConsoleRpcError);

      // Whitelist add / remove conversation & user
      await rpc.methods.get('whitelist-add')!.handler({ targetType: 'conversation', targetId: 'g-vip' }, callContext);
      expect(shouldBypassInbound(engine.config, { sender: 'anyone', conversationId: 'g-vip' }, engine.getWhitelistOverlay())).toBe(true);

      const removedRes = (await rpc.methods.get('whitelist-remove')!.handler(
        { targetType: 'user', targetId: 'u1' },
        callContext,
      )) as { status: ModerationConsoleStatus };
      expect(removedRes.status.whitelist?.userIds.some((w) => w.id === 'u1')).toBe(false);
      expect(shouldBypassInbound(engine.config, { sender: 'u1', conversationId: 'g-other' }, engine.getWhitelistOverlay())).toBe(false);
    } finally {
      engine.groupReviewQueue.stop();
    }
  });

  it('says it is not protecting while nothing is configured to check messages', async () => {
    const engine = new ModerationEngine();
    engine.configure({});
    const render = (status: ModerationConsoleStatus, locale = 'zh-CN') =>
      renderToStaticMarkup(React.createElement(Page, { initialData: status, locale }));
    const empty = buildModerationConsoleStatus(engine);
    expect(render(empty)).toContain('未生效：没有启用的审核源');
    expect(render(empty)).toContain('所有消息都会直接放行');
    expect(render(empty)).not.toContain('防护运行中');
    expect(render(empty, 'en')).toContain('Not protecting: no active provider');
    const context = { use: () => engine } as never;
    expect(String(await moderationStatusTool.execute({}, context))).toContain('Not protecting');

    // A disabled source checks nothing either; an active one does.
    engine.configure({ sources: [{ id: 'local', type: 'local', enabled: false }] });
    expect(render(buildModerationConsoleStatus(engine))).toContain('未生效：没有启用的审核源');
    engine.configure({ sources: [{ id: 'local', type: 'local' }] });
    expect(render(buildModerationConsoleStatus(engine))).toContain('防护运行中');
    expect(String(await moderationStatusTool.execute({}, context))).not.toContain('Not protecting');
    // A source checks nothing while neither direction is scanned; supervised groups need the inbound scan.
    engine.configure({ sources: [{ id: 'local', type: 'local' }], inbound: { enabled: false }, outbound: { bypass: true } });
    expect(render(buildModerationConsoleStatus(engine))).toContain('未生效：扫描已关闭');
    expect(String(await moderationStatusTool.execute({}, context))).toContain('scans are both off');
  });

  it('renders standalone TSX Console workbench without raw controls, localizes checkText verdict in zh-CN/en, and compiles cleanly', async () => {
    const engine = createConfiguredEngine();
    const status = buildModerationConsoleStatus(engine);
    const html = renderToStaticMarkup(React.createElement(Page, { initialData: status }));
    expect(html).not.toContain('data-slot="workbench-hero"');
    expect(html).not.toContain('data-slot="pipeline-flow"');
    expect(html).toContain('data-slot="stat-grid"');
    expect(html).toContain('data-slot="stat-card"');
    expect(html).toContain('data-slot="master-detail-workbench"');
    expect(html).toContain('data-slot="bot-rail-item"');
    expect(html).toContain('灵敏度: 高');

    const rpc = createModerationConsoleRpc(engine);
    const checkAction = rpc.methods.get('check-text')!;
    const checkVerdict = (await checkAction.handler(
      { text: 'contains forbiddenword here' },
      { signal: new AbortController().signal },
    )) as unknown as ModerationCheckTextResult;

    const zhHtml = renderToStaticMarkup(
      React.createElement(Page, {
        initialData: status,
        initialTab: 'rules',
        initialCheckResult: checkVerdict,
        locale: 'zh-CN',
      }),
    );
    expect(zhHtml).toContain('拦截');
    expect(zhHtml).toContain('高');
    expect(zhHtml).toContain('命中片段');
    expect(zhHtml).toContain('命中审核源');
    expect(zhHtml).toContain('模拟动作');
    expect(zhHtml).toContain('forbiddenword');
    expect(zhHtml).toContain(checkVerdict.actionsI18n!['zh-CN']);

    const enHtml = renderToStaticMarkup(
      React.createElement(Page, {
        initialData: status,
        initialTab: 'rules',
        initialCheckResult: checkVerdict,
        locale: 'en',
      }),
    );
    expect(enHtml).toContain('Blocked');
    expect(enHtml).toContain('High');
    expect(enHtml).toContain('Matched Hits');
    expect(enHtml).toContain('Sources');
    expect(enHtml).toContain('Configured Actions');
    expect(enHtml).toContain('forbiddenword');
    expect(enHtml).toContain(checkVerdict.actionsI18n!.en);

    const pagePath = path.join(pkgRoot, 'pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(source).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(source.match(/variant="destructive"/gu)).toHaveLength(1);
    expect(extractPageMetadata(source, pagePath)).toMatchObject({ title: '内容审核', icon: 'ShieldAlert' });

    const uiReport = checkPluginPageUi(pkgRoot);
    expect(uiReport.findings).toEqual([]);
    expect(uiReport.directiveProblems).toEqual([]);

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-cm-client-build-'));
    try {
      const builder = new TypeScriptClientBuilder({
        outDir,
        projectRoot: pkgRoot,
      });
      const built = await builder.load<{ hash: string; metadata: Record<string, unknown> }>(pagePath, {
        owner: 'content-moderation',
        localName: 'index',
        feature: 'zhin.page',
        generation: 1,
      });
      expect(built.hash).toMatch(/^[0-9a-f]+$/u);
      expect(built.metadata).toMatchObject({ title: '内容审核', icon: 'ShieldAlert' });
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('renders ContentModerationWorkbench safely with empty {} or null payload', () => {
    for (const initialTab of ['queue', 'whitelist', 'rules'] as const) {
      const emptyHtml = renderToStaticMarkup(
        React.createElement(Page, { initialData: {}, initialTab }),
      );
      expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
      expect(emptyHtml).not.toContain('data-slot="pipeline-flow"');
      expect(emptyHtml).toContain('data-slot="stat-grid"');
    }

    const nullHtml = renderToStaticMarkup(
      React.createElement(Page, { initialData: null }),
    );
    expect(nullHtml.length).toBeGreaterThan(0);
  });
});
