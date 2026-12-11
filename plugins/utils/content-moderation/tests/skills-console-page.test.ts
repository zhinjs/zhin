import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseAgentToolDefinition } from '@zhin.js/tool';
import { SnapshotStore, rootPluginId } from 'zhin.js/plugin-runtime';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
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
        audit: () => {},
      });

      const beforeStatus = (await rpc.methods.get('status')!.handler({}, callContext)) as unknown as ModerationConsoleStatus;
      expect(beforeStatus.pendingReviewsCount).toBe(1);
      expect(beforeStatus.stats?.scanned).toBe(1);
      expect(beforeStatus.stats?.blocked).toBe(1);
      expect(beforeStatus.reviewQueue?.length).toBe(2);

      const pendingItem = beforeStatus.reviewQueue!.find((item) => item.source === 'group-review')!;
      const scannedItem = beforeStatus.reviewQueue!.find((item) => item.source === 'rule-scan')!;

      // Reject pending item -> invokes recall() + resolves queued.done as true
      const rejectMethod = rpc.methods.get('reject')!;
      expect(rejectMethod.requiredPermissions).toEqual([MODERATION_WRITE_PERMISSION]);
      await rejectMethod.handler({ id: pendingItem.id }, callContext);
      expect(await queued.done).toBe(true);
      expect(recallSpy).toHaveBeenCalledTimes(1);

      // Approve scanned item with addToWhitelist=true -> adds user-bad to runtime whitelist
      const approveMethod = rpc.methods.get('approve')!;
      expect(approveMethod.requiredPermissions).toEqual([MODERATION_WRITE_PERMISSION]);
      const approvedRes = (await approveMethod.handler(
        { id: scannedItem.id, addToWhitelist: true },
        callContext,
      )) as { status: ModerationConsoleStatus };
      expect(approvedRes.status.pendingReviewsCount).toBe(0);
      expect(approvedRes.status.stats?.approved).toBe(1);
      expect(approvedRes.status.stats?.rejected).toBe(1);
      expect(approvedRes.status.whitelist?.userIds.some((w) => w.id === 'user-bad' && w.source === 'runtime')).toBe(true);
      expect(shouldBypassInbound(engine.config, { sender: 'user-bad', conversationId: 'g-other' }, engine.getWhitelistOverlay())).toBe(true);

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

  it('renders standalone TSX Console workbench without raw controls and compiles cleanly', async () => {
    const engine = createConfiguredEngine();
    const status = buildModerationConsoleStatus(engine);
    const html = renderToStaticMarkup(React.createElement(Page, { initialData: status }));
    expect(html).toContain('console-stat-card');
    expect(html).toContain('high');

    const pagePath = path.join(pkgRoot, 'pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(source).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(source.match(/variant="destructive"/gu)).toHaveLength(1);
    expect(extractPageMetadata(source, pagePath)).toMatchObject({ title: '内容审核', icon: 'ShieldAlert' });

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
});
