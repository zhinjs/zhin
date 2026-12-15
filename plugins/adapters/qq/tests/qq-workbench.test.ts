import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import QqPage, { meta } from '../pages/index/index.js';
import { QQ_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { QqAccountForm, validateQqForm } from '../pages/index/QqAccountForm.js';
import {
  ALL_QQ_INTENTS,
  buildSavePayload,
  buildWebhookPreviewUrl,
  emptyQqFormValues,
  formValuesFromAccount,
  importQqEndpoint,
  mergeQqAccounts,
  normalizeEndpointSummaries,
  normalizeQqDrift,
  normalizeQqProfiles,
  normalizeQqStatus,
  testQqEndpoint,
  writebackQqEndpoints,
} from '../pages/index/rpc.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/qq/tests');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(testsDir, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
const { renderToString } = consoleUiRequire('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/console-ui/tailwind-classes');

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    React.createElement(
      ConsoleUiI18nProvider,
      { locale },
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(QqPage, props),
      ),
    ),
  );
}

function assertNoNestedButtons(html: string): void {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/giu;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    } else {
      expect(depth, `nested <button> detected near: ${html.slice(match.index, match.index + 80)}`).toBe(0);
      depth += 1;
    }
  }
  expect(depth).toBe(0);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('QQ workbench metadata and static UI contracts', () => {
  it('preserves requiredPermissions, omits section, and avoids title collisions in keywords', () => {
    expect(meta.requiredPermissions).toEqual(['qq:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(meta.title.toLowerCase());
    expect(meta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(meta.titleI18n?.en?.toLowerCase());
  });

  it('uses only Console-scale Tailwind classes, no native form controls, and no unsafe browser patterns', async () => {
    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };
    const pageDir = path.resolve(testsDir, '../pages/index');
    const files = fs.readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        const findings = classifyClassList(match[1]);
        expect(findings, `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }
  });
});

describe('QQ workbench RPC normalizers and payloads', () => {
  it('defensively normalizes empty {}, null, and malformed inputs without throwing', () => {
    for (const input of [{}, null, undefined, 'bad', 42]) {
      const status = normalizeQqStatus(input);
      expect(status.adapterKey).toBe('qq');
      expect(status.bind.state).toBe('idle');
      expect(status.runtimeEndpoints).toEqual([]);
      expect(status.configured).toEqual([]);
      expect(normalizeQqProfiles(input)).toEqual({});
      expect(normalizeEndpointSummaries(input)).toEqual([]);
      expect(normalizeQqDrift(input)).toEqual({
        authority: 'config',
        entries: [],
        unverifiedIds: [],
        canImport: false,
        canWriteback: false,
        hasDivergence: false,
      });
    }
  });

  it('distinguishes console-origin snapshot_only from actual config drift', () => {
    const consoleOnly = normalizeQqDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'console-bot', kind: 'snapshot_only', origin: 'console' }],
    });
    expect(consoleOnly.hasDivergence).toBe(false);
    expect(consoleOnly.canWriteback).toBe(true);

    const diverged = normalizeQqDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'yaml-bot', kind: 'config_only', desiredEnabled: true }],
    });
    expect(diverged.hasDivergence).toBe(true);
    expect(diverged.entries[0]).toMatchObject({ id: 'yaml-bot', kind: 'config_only', desiredEnabled: true });
  });

  it('sends endpoint.test at top-level and endpoint-import / endpoint-writeback in plugin data', async () => {
    const calls: Array<{ type: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ type: String(body.type ?? ''), body });
        return new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true, latencyMs: 12 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const testResult = await testQqEndpoint('qq', 'qq~bot-1');
    expect(testResult.connected).toBe(true);
    expect(calls[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'qq',
      endpointKey: 'qq~bot-1',
    });

    await importQqEndpoint('root/qq', {
      id: 'bot-1',
      start: true,
      expectedGeneration: 2,
      expectedRevision: 5,
      confirmMigration: true,
    });
    expect(calls[1]?.body).toMatchObject({
      type: 'plugin.root/qq.endpoint-import',
      data: { id: 'bot-1', start: true, expectedGeneration: 2, expectedRevision: 5, confirmMigration: true },
    });

    await writebackQqEndpoints('root/qq', {
      ids: ['bot-1'],
      expectedGeneration: 2,
    });
    expect(calls[2]?.body).toMatchObject({
      type: 'plugin.root/qq.endpoint-writeback',
      data: { ids: ['bot-1'], expectedGeneration: 2 },
    });
  });

  it('preserves form validation and CAS save payloads including confirmMigration', () => {
    const form = {
      ...emptyQqFormValues(),
      id: 'qq-main',
      appid: '102030405',
      secret: '${QQ_SECRET}',
      mode: 'webhook' as const,
      sandbox: true,
      webhookPath: '/qq/custom',
      logLevel: 'debug' as const,
      prefixMode: 'custom' as const,
      commandPrefix: '#',
    };
    expect(validateQqForm(form, 'add', QQ_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();

    const payload = buildSavePayload(
      'add',
      form,
      { generation: 3, revision: 4, confirmMigration: true },
    );
    expect(payload).toMatchObject({
      operation: 'add',
      id: 'qq-main',
      expectedGeneration: 3,
      expectedRevision: 4,
      confirmMigration: true,
      values: {
        appid: '102030405',
        secret: '${QQ_SECRET}',
        mode: 'webhook',
        sandbox: true,
        webhookPath: '/qq/custom',
        logLevel: 'debug',
        commandPrefix: '#',
      },
    });
    expect(buildWebhookPreviewUrl('https://bot.example.com/', 'qq/custom')).toBe('https://bot.example.com/qq/custom');

    const status = normalizeQqStatus({
      configured: [{ id: 'qq-main', instanceId: 'inst-1', values: { appid: '102030405', mode: 'webhook', sandbox: 'true' } }],
      runtime: {
        generation: 3,
        revision: 4,
        endpoints: [{ instanceId: 'inst-1', canonicalId: 'qq~qq-main', endpointId: 'qq-main', desiredEnabled: true, started: true, admitted: true }],
      },
    });
    const profiles = normalizeQqProfiles({
      endpoints: {
        'inst-1': { id: 'qq-main', instanceId: 'inst-1', appid: '102030405', botKind: 'private', mode: 'webhook', sandbox: true, webhookPath: '/qq/custom', logLevel: 'info', commandPrefix: '' },
      },
    });
    const merged = mergeQqAccounts(status, profiles, []);
    expect(merged).toHaveLength(1);
    const editValues = formValuesFromAccount(merged[0]!);
    expect(editValues.prefixMode).toBe('none');
    expect(editValues.mode).toBe('webhook');
    expect(editValues.sandbox).toBe(true);
    expect(editValues.logLevel).toBe('info');
  });
});

describe('QQ flagship workbench SSR layout regression', () => {
  it('mounts safely with empty {} and null payloads using all workbench primitives', () => {
    for (const emptyProps of [
      { initialStatus: {}, initialProfiles: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialProfiles: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderWorkbench(emptyProps);
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-workbench-topbar"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).toContain('data-slot="qr-stage-card"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      assertNoNestedButtons(html);
    }
  });

  it('renders populated dual-mode bots, rail switches, probe results, intents matrix, /scope/qq chat link, and migration/drift banners', () => {
    const html = renderWorkbench({
      initialStatus: {
        adapterKey: 'qq',
        displayName: 'QQ',
        docsUrl: 'https://zhin.js.org/adapters/qq',
        canAdd: true,
        canRemove: true,
        configured: [
          { id: 'qq-prod-ws', instanceId: 'inst-1', values: { appid: '102030405', mode: 'websocket', botKind: 'public', sandbox: 'false', logLevel: 'info', secret: '••••••' } },
          { id: 'qq-sandbox-hook', instanceId: 'inst-2', values: { appid: '908070605', mode: 'webhook', botKind: 'private', sandbox: 'true', webhookPath: '/qq/hook', logLevel: 'debug', secret: '••••••' } },
        ],
        runtime: {
          adapterId: 'qq',
          generation: 2,
          revision: 9,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            { instanceId: 'inst-1', canonicalId: 'qq~qq-prod-ws', endpointId: 'qq-prod-ws', desiredEnabled: true, started: true, admitted: true },
            { instanceId: 'inst-2', canonicalId: 'qq~qq-sandbox-hook', endpointId: 'qq-sandbox-hook', desiredEnabled: false, started: false, admitted: true },
          ],
        },
        extra: { bindState: 'idle' },
      },
      initialProfiles: {
        endpoints: {
          'inst-1': {
            id: 'qq-prod-ws',
            instanceId: 'inst-1',
            appid: '102030405',
            botKind: 'public',
            mode: 'websocket',
            sandbox: false,
            streaming: true,
            streamingIntervalMs: 500,
            logLevel: 'info',
            intents: ['GROUP_AND_C2C_EVENT', 'PUBLIC_GUILD_MESSAGES', 'INTERACTION'],
          },
          'inst-2': {
            id: 'qq-sandbox-hook',
            instanceId: 'inst-2',
            appid: '908070605',
            botKind: 'private',
            mode: 'webhook',
            sandbox: true,
            webhookPath: '/qq/hook',
            streaming: true,
            logLevel: 'debug',
            commandPrefix: '#',
            intents: ['GROUP_AND_C2C_EVENT', 'GUILD_MESSAGES'],
          },
        },
      },
      initialEndpoints: {
        endpoints: [
          {
            id: 'qq~qq-prod-ws',
            endpoint: { id: 'qq~qq-prod-ws', adapter: 'qq' },
            name: 'qq-prod-ws',
            adapter: 'qq',
            connected: true,
            status: 'online',
            messageStats: { sent: 18, received: 64 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'qq-yaml-only', kind: 'config_only' }],
      },
      initialTestFeedback: {
        'inst-1': {
          accountKey: 'inst-1',
          instanceId: 'inst-1',
          endpointKey: 'qq~qq-prod-ws',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 14,
          phase: 'online',
          transportState: 'open',
          message: 'Endpoint 已连接',
          testedAt: Date.now(),
        },
      },
    });

    expect(html.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(html).toContain('role="switch"');
    expect(html).toContain('/scope/qq/qq-prod-ws');
    expect(html).toContain('14 ms');
    expect(html).toContain('Endpoint 已连接');
    expect(html).toContain(`3 / ${ALL_QQ_INTENTS.length}`);
    expect(html).toContain('GROUP_AND_C2C_EVENT');
    expect(html).toContain(QQ_WORKBENCH_MESSAGES['zh-CN'].migrationConfirmAction);
    assertNoNestedButtons(html);
  });

  it('renders QR scanned domain choice cards inside QrStageCard', () => {
    const html = renderWorkbench({
      initialStatus: {
        adapterKey: 'qq',
        displayName: 'QQ',
        canAdd: true,
        canRemove: true,
        configured: [],
        runtime: {
          adapterId: 'qq',
          generation: 1,
          revision: 1,
          needsMigration: false,
          canManage: true,
          canMigrate: false,
          canUpdate: true,
          canReplace: true,
          endpoints: [],
        },
        extra: {
          bindState: 'scanned',
          bindEndpoint: 'qq-scanned-bot',
          scanUrl: 'https://q.qq.com/bot/bind?task=123',
        },
      },
    });
    expect(html).toContain('data-slot="qr-stage-card"');
    expect(html).toContain('qq-scanned-bot');
    expect(html).toContain(QQ_WORKBENCH_MESSAGES['zh-CN'].qrChoosePublic);
    expect(html).toContain(QQ_WORKBENCH_MESSAGES['zh-CN'].qrChoosePrivate);
    assertNoNestedButtons(html);
  });

  it('renders English locale workbench and QqAccountForm with webhook preview and validation alert', () => {
    expect(Object.keys(QQ_WORKBENCH_MESSAGES.en).sort()).toEqual(
      Object.keys(QQ_WORKBENCH_MESSAGES['zh-CN']).sort(),
    );

    const enHtml = renderWorkbench(
      {
        localeOverride: 'en',
        initialStatus: {
          adapterKey: 'qq',
          displayName: 'QQ',
          configured: [{ id: 'en-bot', instanceId: 'inst-en', values: { appid: '555666', mode: 'webhook', sandbox: 'true' } }],
          runtime: {
            adapterId: 'qq',
            generation: 1,
            revision: 1,
            needsMigration: false,
            canManage: true,
            canMigrate: false,
            canUpdate: true,
            canReplace: true,
            endpoints: [{ instanceId: 'inst-en', canonicalId: 'qq~en-bot', endpointId: 'en-bot', desiredEnabled: true, started: true, admitted: true }],
          },
        },
        initialProfiles: {
          endpoints: {
            'inst-en': { id: 'en-bot', instanceId: 'inst-en', appid: '555666', botKind: 'public', mode: 'webhook', sandbox: true, webhookPath: '/qq/en-hook', logLevel: 'warn' },
          },
        },
      },
      'en',
    );
    expect(enHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(enHtml).toContain('data-slot="adapter-account-card"');
    expect(enHtml).toContain('/qq/en-hook');
    assertNoNestedButtons(enHtml);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(QqAccountForm, {
          mode: 'edit',
          values: {
            ...emptyQqFormValues(),
            id: 'qq-hook',
            appid: '123456',
            mode: 'webhook',
            webhookPath: '/qq/webhook',
            sandbox: true,
          },
          onChange: () => undefined,
          onSubmit: () => undefined,
          submitting: false,
          error: '校验错误示例',
          originalId: 'qq-hook',
          originalAppid: '123456',
          secretConfigured: true,
          submitLabel: '保存修改',
          idPrefix: 'test-qq',
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('校验错误示例');
    expect(formHtml).toContain('/qq/webhook');
    expect(formHtml).toContain('留空则沿用已保存密钥');
    assertNoNestedButtons(formHtml);
  });

  it('allows blank secret on replace and edit while still requiring it on add', () => {
    const base = {
      ...emptyQqFormValues(),
      id: 'qq-main',
      appid: '102030405',
      secret: '',
    };
    expect(validateQqForm(base, 'add', QQ_WORKBENCH_MESSAGES['zh-CN'])).toBe(
      QQ_WORKBENCH_MESSAGES['zh-CN'].validationSecretRequired,
    );
    expect(validateQqForm(base, 'edit', QQ_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(validateQqForm(base, 'replace', QQ_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
  });
});
