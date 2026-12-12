import { readdir, readFile } from 'node:fs/promises';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { classifyClass } from '@zhin.js/console-ui/tailwind-classes';
import { rootPluginId } from 'zhin.js';
import { defineAdapter } from 'zhin.js/adapter';
import type { PluginConsoleRpcCall } from '@zhin.js/plugin-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { TelegramAdapter } from '../src/adapter.js';
import { createTelegramConsoleRpc } from '../src/console.js';
import { telegramConsoleSpec } from '../src/console-spec.js';
import TelegramWorkbenchPage, { meta as pageMeta } from '../pages/index/index.js';
import { AccountEditorDialog, ConnectionTestDialog, DeleteAccountDialog, MigrationConfirmDialog } from '../pages/index/AccountDialogs.js';
import { AccountList } from '../pages/index/AccountList.js';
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

const pagesDirUrl = new URL('../pages/index/', import.meta.url);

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

  it('mounts cleanly with empty {} payloads (plugin-ui-audit empty-mount regression)', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderToString(React.createElement(TelegramWorkbenchPage, {}))).not.toThrow();

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(OnboardingGuidePanel, { accounts, i18n: noopI18n })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(AccountList, {
        accounts,
        selectedId: null,
        canWrite: false,
        canRemove: false,
        busyId: null,
        onSelectAccount: () => {},
        onToggleStart: () => {},
        onTestConnection: () => {},
        onEdit: () => {},
        onDelete: () => {},
        onOpenAdd: () => {},
        i18n: noopI18n,
      })),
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
    expect(entries).toContain('index.tsx');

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
});
