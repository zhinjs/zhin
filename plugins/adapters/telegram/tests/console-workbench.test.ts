import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { classifyClass } from '@zhin.js/ui/tailwind-classes';
import { PageChromeProvider } from '@zhin.js/ui';
import { rootPluginId } from 'zhin.js';
import { defineAdapter } from 'zhin.js/adapter';
import type { PluginConsoleRpcCall } from '@zhin.js/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { TelegramAdapter } from '../src/adapter.js';
import { createTelegramConsoleRpc } from '../src/console.js';
import { telegramConsoleSpec } from '../src/console-spec.js';
import TelegramWorkbenchPage, { meta as pageMeta } from '../pages/index/index.js';
import {
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  buildTelegramAccountSubmitPayload,
} from '../pages/index/AccountDialogs.js';
import { OnboardingGuidePanel } from '../pages/index/OnboardingGuidePanel.js';
import {
  TELEGRAM_ADAPTER_KEY,
  TELEGRAM_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callPluginRpc,
  generateWebhookSecretToken,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  testTelegramEndpointConnection,
} from '../pages/index/workbench.js';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pagesDirUrl = new URL('../pages/index/', import.meta.url);

function findDuplicateVisibleLongText(html: string): [string, number][] {
  const textChunks: string[] = [];
  const skippedTags = new Set(['style', 'code', 'pre']);
  let skipDepth = 0;
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) break;
    if (skipDepth === 0 && lt > pos) {
      const chunk = html.slice(pos, lt).replace(/\s+/gu, ' ').trim();
      if (chunk.length >= 16) textChunks.push(chunk);
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) break;
    const rawTag = html.slice(lt + 1, gt).trim();
    const closing = rawTag.startsWith('/');
    const nameToken = (closing ? rawTag.slice(1) : rawTag).split(/[\s/]/u, 1)[0]?.toLowerCase() ?? '';
    const selfClosing = rawTag.endsWith('/');
    if (skippedTags.has(nameToken) && !selfClosing) {
      skipDepth = closing ? Math.max(0, skipDepth - 1) : skipDepth + 1;
    }
    pos = gt + 1;
  }
  const counts = new Map<string, number>();
  for (const chunk of textChunks) {
    counts.set(chunk, (counts.get(chunk) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n > 1);
}

const noopI18n = {
  locale: 'zh-CN' as const,
  t: (text: string, ...args: readonly unknown[]) =>
    text.replace(/\{(\d+)\}/gu, (_m, i) => String(args[Number(i)] ?? '')),
};

class MockProbeTelegramAdapter extends TelegramAdapter {
  constructor(context: ConstructorParameters<typeof TelegramAdapter>[0]) {
    super(context, {
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, result: { id: 999888, username: 'demo_bot' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    });
  }
}

describe('telegram console workbench', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('retains createTelegramConsoleRpc compatibility with CAS mutations and secret masking', async () => {
    const repository = new MemoryDesiredRepository();
    const harness = await createAdapterHarness(
      defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: (context) => new MockProbeTelegramAdapter(context),
      }),
      { endpoints: [] },
      { name: 'telegram', repository },
    );

    try {
      await harness.index.activate(new AbortController().signal);
      const rpc = createTelegramConsoleRpc(() => ({ endpoints: [] }));
      const owner = rootPluginId();
      const call: PluginConsoleRpcCall = {
        signal: new AbortController().signal,
        runtime: {
          owner,
          generation: 1,
          operator: true,
          project: () => harness.index.forOwner(owner),
        },
      };

      const statusHandler = rpc.methods.get('status')!.handler;
      const initialStatus = await statusHandler({}, call) as Record<string, unknown>;
      expect(initialStatus.adapterKey).toBe(TELEGRAM_ADAPTER_KEY);
      expect(initialStatus.canAdd).toBe(true);
      expect(initialStatus.canRemove).toBe(true);
      expect(Array.isArray(initialStatus.fields)).toBe(true);

      const fieldKeys = (initialStatus.fields as Array<{ key: string }>).map((f) => f.key);
      expect(fieldKeys).toEqual(expect.arrayContaining([
        'token',
        'polling',
        'webhook.domain',
        'webhook.path',
        'webhook.secretToken',
        'streaming',
        'streamingIntervalMs',
        'apiBaseUrl',
        'commandPrefix',
      ]));
      expect(telegramConsoleSpec.readPermission).toBe('telegram:read');
      expect(telegramConsoleSpec.writePermission).toBe('telegram:write');

      const addRes = await rpc.methods.get('endpoint-add')!.handler({
        id: 'tg-main',
        expectedGeneration: 1,
        expectedRevision: harness.adapter.revision,
        values: {
          token: '123456:AAH-SECRET-TOKEN',
          polling: 'false',
          'webhook.domain': 'https://bot.example.com',
          'webhook.path': '/telegram/hook',
          'webhook.secretToken': 'hook-secret-xyz',
          streaming: 'true',
          streamingIntervalMs: '600',
          apiBaseUrl: 'https://tg-proxy.example.com',
          commandPrefix: '!',
        },
      }, call) as { saved: boolean; runtime: { revision: number } };
      expect(addRes.saved).toBe(true);

      // Stale CAS revision is rejected.
      await expect(
        rpc.methods.get('endpoint-update')!.handler({
          id: 'tg-main',
          expectedGeneration: 1,
          expectedRevision: 0,
          values: { streaming: 'false' },
        }, call),
      ).rejects.toMatchObject({ code: 'conflict' });

      // Valid update modifies mutable fields including clearing commandPrefix.
      const updateRes = await rpc.methods.get('endpoint-update')!.handler({
        id: 'tg-main',
        expectedGeneration: 1,
        expectedRevision: addRes.runtime.revision,
        values: {
          polling: 'true',
          streaming: 'false',
          commandPrefix: '',
        },
      }, call) as { saved: boolean; runtime: { revision: number; endpoints: Array<{ instanceId: string }> } };
      expect(updateRes.saved).toBe(true);

      const afterStatus = await statusHandler({}, call) as {
        configured: Array<{ id: string; instanceId?: string; values: Record<string, string> }>;
      };
      const entry = afterStatus.configured.find((c) => c.id === 'tg-main');
      expect(entry).toBeDefined();
      expect(entry?.values.polling).toBe('true');
      expect(entry?.values.streaming).toBe('false');
      expect(entry?.values.commandPrefix).toBe('');
      expect(entry?.values.apiBaseUrl).toBe('https://tg-proxy.example.com');
      expect(JSON.stringify(afterStatus)).not.toContain('123456:AAH-SECRET-TOKEN');
      expect(JSON.stringify(afterStatus)).not.toContain('hook-secret-xyz');

      const removeRes = await rpc.methods.get('endpoint-remove')!.handler({
        instanceId: updateRes.runtime.endpoints[0]!.instanceId,
        id: 'tg-main',
        expectedGeneration: 1,
        expectedRevision: updateRes.runtime.revision,
      }, call) as { saved: boolean };
      expect(removeRes.saved).toBe(true);
    } finally {
      await harness.stop();
    }
  });

  it('defensively normalizes empty {} or partial RPC payloads without throwing', () => {
    const emptyStatus = normalizeStatus({});
    expect(emptyStatus).toMatchObject({
      adapterKey: 'telegram',
      configured: [],
      running: [],
      fields: [],
      canAdd: false,
      canRemove: false,
      configStore: false,
    });
    expect(normalizeStatus(null).configured).toEqual([]);
    expect(normalizeEndpointSummaries({})).toEqual([]);
    expect(normalizeDrift({})).toEqual({ hasDrift: false, entries: [] });
    expect(normalizeDrift({ entries: [{ id: 'a', kind: 'config_only' }] })).toEqual({
      hasDrift: true,
      entries: [{ id: 'a', state: 'config_only' }],
    });
    expect(buildAccountViews(emptyStatus, [])).toEqual([]);
  });

  it('builds Telegram account views, Webhook URLs, chat hrefs, and CSPRNG secret tokens', () => {
    const status = normalizeStatus({
      configured: [
        {
          id: 'tg-webhook',
          instanceId: 'inst-1',
          values: {
            polling: 'false',
            'webhook.domain': 'https://tg.example.com',
            'webhook.path': 'hook/tg',
            'webhook.secretToken': '••••••',
            streaming: 'false',
            streamingIntervalMs: '800',
            apiBaseUrl: 'https://proxy.example.com',
            commandPrefix: '',
            token: '${TG_TOKEN}',
          },
        },
      ],
      runtime: {
        generation: 2,
        revision: 3,
        canManage: true,
        endpoints: [
          {
            endpointId: 'tg-webhook',
            instanceId: 'inst-1',
            started: true,
            admitted: true,
          },
        ],
      },
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          adapter: 'telegram',
          name: 'tg-webhook',
          status: 'online',
          phase: 'online',
          connected: true,
          transportLabel: 'Webhook',
          endpoint: { id: 'tg-webhook', name: 'tg-webhook' },
        },
        {
          adapter: 'slack',
          name: 'ignored',
          status: 'online',
          connected: true,
        },
      ],
    });

    const accounts = buildAccountViews(status, summaries);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: 'tg-webhook',
      mode: 'webhook',
      webhookDomain: 'https://tg.example.com',
      webhookPath: '/hook/tg',
      streaming: false,
      streamingIntervalMs: '800',
      apiBaseUrl: 'https://proxy.example.com',
      commandPrefix: '',
      tokenDisplay: '${TG_TOKEN}',
      running: true,
      online: true,
      phase: 'online',
    });

    expect(buildWebhookUrl('https://bot.example.com/', 'custom/hook')).toBe('https://bot.example.com/custom/hook');
    expect(accountChatHref('tg/main')).toBe('/scope/telegram/tg%2Fmain');

    const secret = generateWebhookSecretToken(32);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{32}$/u);
  });

  it('sends plugin RPC params inside { data } and endpoint.test at top-level via apiFetch', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await callPluginRpc('telegram', 'endpoint-add', { id: 'bot1', values: { token: 'x' } });
    const pluginCallBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(pluginCallBody.type).toBe('plugin.telegram.endpoint-add');
    expect(pluginCallBody.data).toEqual({ id: 'bot1', values: { token: 'x' } });
    expect(pluginCallBody.id).toBeUndefined();

    await testTelegramEndpointConnection('bot1');
    const consoleCallBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(consoleCallBody).toMatchObject({
      type: 'endpoint.test',
      adapter: 'telegram',
      endpointKey: 'bot1',
    });
  });

  it('does not report an account added in the Console as config drift', () => {
    const banner = '发现运行时账号与 zhin.config.yml 不一致';
    const consoleOnly = { id: 'web-added', kind: 'snapshot_only', origin: 'console' };
    const render = (entries: readonly unknown[]) => renderToString(
      React.createElement(
        PageChromeProvider,
        null,
        React.createElement(TelegramWorkbenchPage as React.ComponentType<any>, {
          pluginId: 'telegram',
          initialStatus: {
            canAdd: true,
            canRemove: true,
            configStore: true,
            configured: [{ id: 'web-added', instanceId: 'inst-1', values: { polling: 'true' } }],
            runtime: {
              adapterId: 'telegram',
              generation: 1,
              revision: 1,
              needsMigration: false,
              canManage: true,
              canMigrate: true,
              canUpdate: true,
              canReplace: true,
              endpoints: [{ endpointId: 'web-added', canonicalId: 'web-added', instanceId: 'inst-1', started: true, desiredEnabled: true, admitted: true }],
            },
          },
          initialDrift: { authority: 'snapshot', entries },
        }),
      ),
    );

    expect(normalizeDrift({ entries: [consoleOnly] }).hasDrift).toBe(false);
    expect(render([consoleOnly])).not.toContain(banner);
    // Removed from the file, or a real difference next to it: still reported.
    expect(render([{ id: 'web-added', kind: 'snapshot_only' }])).toContain(banner);
    expect(render([consoleOnly, { id: 'yaml-only', kind: 'config_only' }])).toContain(banner);
  });

  it('mounts cleanly for empty/null props and renders AdapterWorkbenchShell, AdapterAccountCard, AdapterEmptyGuide, Streaming & Proxy summary', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    const renderPage = (props?: Record<string, unknown> | null) =>
      renderToString(
        React.createElement(
          PageChromeProvider,
          null,
          React.createElement(TelegramWorkbenchPage as React.ComponentType<any>, props),
        ),
      );

    for (const variant of [undefined, {}, null]) {
      const html = renderPage(variant);
      expect(html).toContain('Telegram');
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-workbench-topbar"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
      expect(findDuplicateVisibleLongText(html)).toEqual([]);
    }

    const populatedHtml = renderPage({
      pluginId: 'telegram',
      initialStatus: {
        adapterKey: 'telegram',
        displayName: 'Telegram Bot',
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [
          {
            id: 'tg-poll',
            instanceId: 'inst-poll',
            values: {
              polling: 'true',
              token: '••••••',
              streaming: 'true',
              streamingIntervalMs: '800',
              apiBaseUrl: 'https://tg-proxy.example.com',
              commandPrefix: '!',
            },
          },
          {
            id: 'tg-webhook',
            instanceId: 'inst-hook',
            values: {
              polling: 'false',
              token: '••••••',
              'webhook.domain': 'https://tg.example.com',
              'webhook.path': '/telegram/hook',
              'webhook.secretToken': '••••••',
              streaming: 'false',
            },
          },
        ],
        runtime: {
          adapterId: 'telegram',
          generation: 3,
          revision: 6,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          needsMigration: false,
          endpoints: [
            { instanceId: 'inst-poll', canonicalId: 'tg-poll', endpointId: 'tg-poll', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
            { instanceId: 'inst-hook', canonicalId: 'tg-webhook', endpointId: 'tg-webhook', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
          ],
        },
      },
      initialEndpoints: {
        endpoints: [
          {
            adapter: 'telegram',
            name: 'tg-poll',
            status: 'online',
            connected: true,
            phase: 'online',
            transportState: 'open',
            transportLabel: 'Long Polling',
            endpoint: { id: 'tg-poll', adapter: 'telegram' },
          },
        ],
      },
      initialDrift: { entries: [{ id: 'tg-yaml', kind: 'config_only' }] },
      initialTestFeedback: {
        'tg-poll': {
          connected: true,
          latencyMs: 14,
          message: 'Telegram Bot API OK',
        },
      },
    });

    expect(populatedHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(populatedHtml).toContain('data-slot="adapter-account-grid"');
    expect(populatedHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(populatedHtml).not.toContain('data-slot="workbench-hero"');
    expect(populatedHtml).not.toContain('data-slot="pipeline-flow"');
    expect(populatedHtml).toContain('tabular-nums');
    expect(populatedHtml).toContain('tg-poll');
    expect(populatedHtml).toContain('tg-webhook');
    expect(populatedHtml).toContain('role="switch"');
    expect(populatedHtml).toContain('/scope/telegram/tg-poll');
    expect(populatedHtml).toContain('Telegram Bot API OK');
    expect(populatedHtml).toContain('800 ms');
    expect(populatedHtml).toContain('https://tg-proxy.example.com');
    expect(populatedHtml).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
    expect(findDuplicateVisibleLongText(populatedHtml)).toEqual([]);

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(OnboardingGuidePanel, { accounts, i18n: noopI18n })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(AccountEditorDialog, {
        mode: { open: false },
        status: emptyStatus,
        onClose: () => {},
        onSubmit: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(DeleteAccountDialog, {
        target: null,
        onClose: () => {},
        onConfirm: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(MigrationConfirmDialog, {
        open: false,
        onClose: () => {},
        onConfirm: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(ConnectionTestDialog, {
        state: null,
        onClose: () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();

    expect(TELEGRAM_DICTIONARY['Telegram 机器人']).toBe('Telegram Bot');
  });

  it('passes console-ui scale/control hygiene and keeps keywords, crypto, and RPC hygiene', async () => {
    const entries = await readdir(pagesDirUrl);
    const sources = await Promise.all(
      entries
        .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
        .map(async (file) => ({ file, code: await readFile(new URL(file, pagesDirUrl), 'utf8') })),
    );

    expect(entries).not.toContain('index.ts');
    expect(entries).not.toContain('AccountList.tsx');
    expect(entries).toContain('index.tsx');

    const combined = sources.map((s) => s.code).join('\n');
    expect(combined).toContain('WorkbenchDrawer');
    expect(combined).toContain('AdapterWorkbenchShell');
    expect(combined).toContain('AdapterAccountCard');
    expect(combined).toContain('AdapterEmptyGuide');
    expect(combined).not.toContain('WorkbenchHero');
    expect(combined).not.toContain('PipelineFlow');
    expect(combined).not.toContain('MasterDetailWorkbench');
    expect(combined).not.toContain('BotRailItem');

    for (const { file, code } of sources) {
      expect(code, file).not.toContain('AdapterConsolePage');
      expect(code, file).not.toContain('createAdapterConsolePage');
      expect(code, file).not.toMatch(/\bMath\.random\b/u);
      if (file.endsWith('.tsx')) {
        expect(code, file).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
        for (const match of code.matchAll(/className="([^"]+)"/gu)) {
          for (const cls of match[1]!.split(/\s+/u).filter(Boolean)) {
            expect(classifyClass(cls), `${file}:${cls}`).toBeNull();
          }
        }
      }
    }

    const uiAudit = checkPluginPageUi(pluginRoot);
    expect(uiAudit.findings).toEqual([]);
    expect(uiAudit.directiveProblems).toEqual([]);

    const workbenchCode = sources.find((s) => s.file === 'workbench.ts')?.code ?? '';
    expect(workbenchCode).toContain('res.text()');
    expect(workbenchCode).toContain('JSON.parse(');
    expect(workbenchCode).toContain('handleUnauthorized(');
    expect(workbenchCode).toContain('apiFetch(');
    expect(workbenchCode).toContain('resolvePluginId(');

    expect(pageMeta.section).toBeUndefined();
    expect(pageMeta.keywords?.['zh-CN']).not.toContain(pageMeta.title);
    expect(pageMeta.keywords?.en).not.toContain(pageMeta.titleI18n?.en);
  });

  it('omits residual webhook fields in Polling mode and allows blank token on edit/replace', () => {
    const fieldMap = new Map(telegramConsoleSpec.fields.map((f) => [f.key, f]));

    // Polling mode must not submit residual webhook.* fields
    const pollingAdd = buildTelegramAccountSubmitPayload({
      isEdit: false,
      accountId: 'tg-poll',
      identityChanged: false,
      values: {
        polling: 'true',
        token: '123456:AAH_TEST',
        'webhook.domain': 'https://stale.example.com',
        'webhook.path': '/telegram/stale',
        'webhook.secretToken': 'stale-secret',
      },
      initialValues: {},
      touchedCommandPrefix: false,
      autoStart: true,
      fieldMap,
      t: noopI18n.t,
    });
    expect(pollingAdd).toEqual({
      ok: true,
      payload: {
        kind: 'add',
        id: 'tg-poll',
        autoStart: true,
        values: {
          polling: 'true',
          token: '123456:AAH_TEST',
        },
      },
    });

    // Replace on edit allows leaving token blank to reuse saved secret and still omits webhook fields in Polling mode
    const pollingReplace = buildTelegramAccountSubmitPayload({
      isEdit: true,
      account: {
        id: 'tg-old',
        instanceId: 'inst-tg-1',
        desiredEnabled: true,
        configuredValues: { polling: 'false', 'webhook.domain': 'https://old.example.com' },
        mode: 'webhook',
        webhookPath: '/telegram/webhook',
        streaming: true,
        streamingIntervalMs: '500',
        running: true,
        online: true,
        phase: 'online',
      },
      accountId: 'tg-new',
      identityChanged: true,
      values: {
        polling: 'true',
        token: '',
        'webhook.domain': 'https://old.example.com',
        'webhook.path': '/telegram/webhook',
        'webhook.secretToken': 'old-secret',
      },
      initialValues: { polling: 'false', 'webhook.domain': 'https://old.example.com' },
      touchedCommandPrefix: false,
      autoStart: false,
      fieldMap,
      t: noopI18n.t,
    });
    expect(pollingReplace).toEqual({
      ok: true,
      payload: {
        kind: 'replace',
        instanceId: 'inst-tg-1',
        id: 'tg-new',
        values: {
          polling: 'true',
        },
      },
    });
  });
});
