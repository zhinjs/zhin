import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { extractPageMetadata } from '../../../../packages/console/pagemanager/src/client-build/static-metadata.js';
import { LarkAdapter } from '../src/adapter.js';
import { larkConsoleSpec } from '../src/console-spec.js';
import { LARK_SDK_LOG_LEVELS } from '../src/sdk-logger.js';
import {
  buildLarkWebhookUrl,
  createEmptyLarkForm,
  createLarkEditBaseline,
  defaultLarkApiBase,
  executeConsoleRpc,
  FEISHU_OPEN_API_BASE,
  generateLarkSecret,
  isLocalOrPrivateOrigin,
  LARK_GLOBAL_OPEN_API_BASE,
  LARK_WORKBENCH_DICTIONARY,
  larkChatHref,
  validateAndBuildLarkAddPayload,
  validateAndBuildLarkEditPayload,
  type LarkRpcRuntime,
} from '../pages/index/workbench-model.js';

const t = (zh: string, ...values: readonly (string | number)[]) =>
  zh.replace(/\{(\d+)\}/g, (match, index) => String(values[Number(index)] ?? match));

function readPageSource(relPath: string): string {
  return readFileSync(new URL(relPath, import.meta.url), 'utf8');
}

describe('lark custom workbench contract & static gates', () => {
  it('declares mode, isFeishu, webhookPath, apiBaseUrl, and logLevel in larkConsoleSpec', () => {
    const adapter = new LarkAdapter({} as never);
    const specKeys = larkConsoleSpec.fields.map((field) => field.key);
    expect(specKeys).toEqual(
      expect.arrayContaining([
        'appId',
        'appSecret',
        'isFeishu',
        'mode',
        'webhookPath',
        'encryptKey',
        'verificationToken',
        'apiBaseUrl',
        'streaming',
        'streamingIntervalMs',
        'logLevel',
      ]),
    );
    for (const key of ['mode', 'webhookPath', 'apiBaseUrl', 'logLevel', 'streaming', 'streamingIntervalMs']) {
      expect(adapter.configurationUpdateFields).toContain(key);
    }
    const logField = larkConsoleSpec.fields.find((field) => field.key === 'logLevel');
    expect(logField?.options?.map((opt) => opt.value)).toEqual([...LARK_SDK_LOG_LEVELS]);
  });

  it('extracts valid page metadata without section or duplicate title keywords', () => {
    const pageUrl = new URL('../pages/index/index.tsx', import.meta.url);
    const source = readFileSync(pageUrl, 'utf8');
    const meta = extractPageMetadata(source, pageUrl.pathname) as {
      title?: string;
      titleI18n?: { en?: string };
      section?: string;
      keywords?: { 'zh-CN'?: string[]; en?: string[] };
    };
    expect(meta.section).toBeUndefined();
    expect(meta.title).toBe('Lark');
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en?.map((item) => item.toLowerCase())).not.toContain(meta.titleI18n?.en?.toLowerCase());
  });

  it('uses console-ui controls exclusively without native elements, Math.random, or extra destructive buttons', () => {
    const tsx = readPageSource('../pages/index/index.tsx');
    const model = readPageSource('../pages/index/workbench-model.ts');
    const wrapper = readPageSource('../pages/index/workbench.ts');

    expect(tsx).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(`${tsx}\n${model}\n${wrapper}`).not.toContain('Math.random');
    expect(tsx.match(/variant="destructive"/gu)).toHaveLength(1);
    expect(tsx).toMatch(/<ConfirmDialog[\s\S]*?variant="destructive"/u);
  });

  it('provides English translations for dual-track onboarding & logLevel workbench copy', () => {
    expect(LARK_WORKBENCH_DICTIONARY['长连接模式（推荐）']).toBeTruthy();
    expect(LARK_WORKBENCH_DICTIONARY['Webhook 事件订阅模式']).toBeTruthy();
    expect(LARK_WORKBENCH_DICTIONARY['SDK 日志级别']).toBeTruthy();
  });
});

describe('lark workbench RPC, dual-track helpers, and CAS edit behavior', () => {
  it('reads res.text() before JSON.parse and rejects HTML payloads with invalid_json', async () => {
    const textSpy = vi.fn(async () => JSON.stringify({ success: true, data: { endpoints: [] } }));
    const runtime: LarkRpcRuntime = {
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: textSpy }) as unknown as Response),
      onUnauthorized: vi.fn(() => true),
      createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
    };

    await expect(executeConsoleRpc('endpoint.list', undefined, runtime)).resolves.toEqual({ endpoints: [] });
    expect(textSpy).toHaveBeenCalledTimes(1);

    const badRuntime: LarkRpcRuntime = {
      ...runtime,
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: async () => '<html>gateway</html>' }) as unknown as Response),
    };
    await expect(executeConsoleRpc('endpoint.list', undefined, badRuntime)).rejects.toMatchObject({
      code: 'invalid_json',
    });
  });

  it('dispatches zhin:auth-required on 401 responses when customFetch is used', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const dispatchEvent = vi.fn();
    (globalThis as { window?: unknown }).window = { dispatchEvent };
    try {
      const runtime: LarkRpcRuntime = {
        fetcher: vi.fn(
          async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ success: false, error: 'Auth required' }) }) as unknown as Response,
        ),
        onUnauthorized: () => false,
        createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
      };

      await expect(executeConsoleRpc('plugin.root/lark.status', undefined, runtime, { customFetch: true })).rejects.toMatchObject({
        status: 401,
      });
      expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'zhin:auth-required' }));
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('generates Lark secrets using crypto.getRandomValues without Math.random', () => {
    const mathSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used');
    });
    try {
      const encryptKey = generateLarkSecret(32);
      const token = generateLarkSecret(24);
      expect(encryptKey).toMatch(/^[A-Za-z0-9]{32}$/u);
      expect(token).toMatch(/^[A-Za-z0-9]{24}$/u);
      expect(mathSpy).not.toHaveBeenCalled();
    } finally {
      mathSpy.mockRestore();
    }
  });

  it('defaults new bots to Feishu websocket mode and supports Lark global + Webhook URL preview', () => {
    const wsDefault = createEmptyLarkForm(['lark-1']);
    expect(wsDefault.id).toBe('lark-2');
    expect(wsDefault.mode).toBe('websocket');
    expect(wsDefault.isFeishu).toBe(true);
    expect(wsDefault.apiBaseUrl).toBe(FEISHU_OPEN_API_BASE);
    expect(wsDefault.logLevel).toBe('error');

    expect(defaultLarkApiBase(false)).toBe(LARK_GLOBAL_OPEN_API_BASE);
    expect(buildLarkWebhookUrl('lark/events', 'https://bot.example.com')).toBe('https://bot.example.com/lark/events');
    expect(isLocalOrPrivateOrigin('http://localhost:8068/lark/webhook')).toBe(true);
    expect(isLocalOrPrivateOrigin('https://bot.example.com/lark/webhook')).toBe(false);
    expect(larkChatHref('lark/main')).toBe('/scope/lark/lark%2Fmain');
  });

  it('validates add payloads (including logLevel & commandPrefix) and preserves mutable vs identity edit semantics', () => {
    const form = {
      ...createEmptyLarkForm([], 'websocket', false),
      appId: 'cli_test123',
      appSecret: 'sec_test123',
      logLevel: 'debug' as const,
      commandPrefix: '/',
    };
    const addResult = validateAndBuildLarkAddPayload(form, t);
    expect(addResult).toEqual({
      ok: true,
      payload: {
        action: 'add',
        id: 'lark-1',
        values: {
          appId: 'cli_test123',
          appSecret: 'sec_test123',
          isFeishu: 'false',
          mode: 'websocket',
          webhookPath: '/lark/webhook',
          apiBaseUrl: LARK_GLOBAL_OPEN_API_BASE,
          streaming: 'true',
          streamingIntervalMs: '1000',
          logLevel: 'debug',
          commandPrefix: '/',
        },
      },
    });

    const baseline = createLarkEditBaseline(
      {
        instanceId: 'lark-inst-1',
        canonicalId: 'lark:lark-1',
        endpointId: 'lark-1',
        revision: 2,
        desiredEnabled: true,
        epoch: 1,
        started: true,
        admitted: true,
      },
      {
        id: 'lark-1',
        instanceId: 'lark-inst-1',
        values: {
          appId: '••••••',
          appSecret: '••••••',
          isFeishu: 'true',
          mode: 'websocket',
          webhookPath: '/lark/webhook',
          apiBaseUrl: FEISHU_OPEN_API_BASE,
          streaming: 'true',
          streamingIntervalMs: '1000',
          logLevel: 'warn',
          commandPrefix: '/',
        },
      },
    );

    expect(baseline.original.logLevel).toBe('warn');
    expect(baseline.original.mode).toBe('websocket');
    expect(baseline.original.commandPrefix).toBe('/');

    // In-place update when changing mode, logLevel, or commandPrefix
    const updateRes = validateAndBuildLarkEditPayload(
      { ...baseline.original, mode: 'webhook', logLevel: 'info', commandPrefix: '' },
      baseline,
      t,
    );
    expect(updateRes).toEqual({
      ok: true,
      payload: {
        action: 'update',
        instanceId: 'lark-inst-1',
        values: {
          mode: 'webhook',
          logLevel: 'info',
          commandPrefix: '',
        },
      },
    });

    // Changing region (isFeishu) triggers replace and requires App ID + App Secret
    const replaceRes = validateAndBuildLarkEditPayload(
      { ...baseline.original, isFeishu: false },
      baseline,
      t,
    );
    expect(replaceRes.ok).toBe(false);
  });
});
