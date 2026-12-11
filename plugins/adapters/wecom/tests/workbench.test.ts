import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { extractPageMetadata } from '../../../../packages/console/pagemanager/src/client-build/static-metadata.js';
import { WecomAdapter } from '../src/adapter.js';
import { wecomConsoleSpec } from '../src/console-spec.js';
import { getAesKey } from '../src/protocol.js';
import {
  buildWecomCallbackUrl,
  createEmptyWecomForm,
  createWecomEditBaseline,
  DEFAULT_WECOM_API_BASE_URL,
  DEFAULT_WECOM_WEBHOOK_PATH,
  executeConsoleRpc,
  generateWecomEncodingAESKey,
  generateWecomToken,
  isLocalOrPrivateOrigin,
  isValidWecomEncodingAESKey,
  validateAndBuildWecomAddPayload,
  validateAndBuildWecomEditPayload,
  WECOM_WORKBENCH_DICTIONARY,
  wecomChatHref,
  type WecomRpcRuntime,
} from '../pages/index/workbench-model.js';

const t = (zh: string, ...values: readonly (string | number)[]) =>
  zh.replace(/\{(\d+)\}/g, (match, index) => String(values[Number(index)] ?? match));

function readPageSource(relPath: string): string {
  return readFileSync(new URL(relPath, import.meta.url), 'utf8');
}

describe('wecom custom workbench contract & static gates', () => {
  it('declares webhookPath and apiBaseUrl in wecomConsoleSpec aligned with WecomAdapter', () => {
    const adapter = new WecomAdapter({} as never);
    const specKeys = wecomConsoleSpec.fields.map((field) => field.key);
    for (const key of adapter.configurationUpdateFields) {
      expect(specKeys).toContain(key);
    }
    expect(specKeys).toEqual(
      expect.arrayContaining(['corpId', 'agentId', 'agentSecret', 'token', 'encodingAESKey', 'webhookPath', 'apiBaseUrl']),
    );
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
    expect(meta.title).toBe('企业微信');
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

  it('provides English translations for primary workbench strings', () => {
    expect(WECOM_WORKBENCH_DICTIONARY['新增企业微信应用']).toBeTruthy();
    expect(WECOM_WORKBENCH_DICTIONARY['复制回调 URL']).toBeTruthy();
  });
});

describe('wecom workbench RPC & crypto helpers', () => {
  it('parses response via text() + JSON.parse and catches invalid JSON cleanly', async () => {
    const textSpy = vi.fn(async () => JSON.stringify({ success: true, data: { ok: true } }));
    const runtime: WecomRpcRuntime = {
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: textSpy }) as unknown as Response),
      onUnauthorized: vi.fn(() => true),
      createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
    };

    await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, runtime)).resolves.toEqual({ ok: true });
    expect(textSpy).toHaveBeenCalledTimes(1);

    const badRuntime: WecomRpcRuntime = {
      ...runtime,
      fetcher: vi.fn(async () => ({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' }) as unknown as Response),
    };
    await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, badRuntime)).rejects.toMatchObject({
      code: 'invalid_json',
      status: 502,
    });
  });

  it('triggers unauthorized handler and dispatches zhin:auth-required on 401 responses', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const dispatchEvent = vi.fn();
    (globalThis as { window?: unknown }).window = { dispatchEvent };
    try {
      const onUnauthorized = vi.fn(() => false);
      const runtime: WecomRpcRuntime = {
        fetcher: vi.fn(
          async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ success: false, error: 'Unauthorized', code: 'unauthorized' }) }) as unknown as Response,
        ),
        onUnauthorized,
        createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
      };

      await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, runtime, { customFetch: true })).rejects.toMatchObject({
        status: 401,
      });
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
      expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'zhin:auth-required' }));
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('generates valid WeCom Token and 43-char EncodingAESKey via crypto.getRandomValues without Math.random', () => {
    const mathSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used');
    });
    try {
      const token = generateWecomToken(24);
      expect(token).toMatch(/^[A-Za-z0-9]{24}$/u);

      const aesKey = generateWecomEncodingAESKey();
      expect(aesKey).toMatch(/^[A-Za-z0-9]{43}$/u);
      expect(isValidWecomEncodingAESKey(aesKey)).toBe(true);
      expect(getAesKey(aesKey)).toHaveLength(32);
      expect(mathSpy).not.toHaveBeenCalled();
    } finally {
      mathSpy.mockRestore();
    }
  });

  it('builds Webhook callback URL preview and classifies private vs public origins', () => {
    expect(buildWecomCallbackUrl('wecom/custom', 'https://bot.example.com/')).toBe('https://bot.example.com/wecom/custom');
    expect(buildWecomCallbackUrl(undefined, 'bot.example.com')).toBe(`https://bot.example.com${DEFAULT_WECOM_WEBHOOK_PATH}`);
    expect(isLocalOrPrivateOrigin('http://127.0.0.1:8086/wecom/callback')).toBe(true);
    expect(isLocalOrPrivateOrigin('https://bot.example.com/wecom/callback')).toBe(false);
    expect(wecomChatHref('corp/1')).toBe('/scope/wecom/corp%2F1');
  });

  it('validates add payloads and prefills edit form with non-secret fields only', () => {
    const addForm = {
      ...createEmptyWecomForm(['wecom-1']),
      corpId: 'ww123',
      agentId: '1000002',
      agentSecret: 'sec-1',
      token: 'tok-1',
      encodingAESKey: generateWecomEncodingAESKey(),
      webhookPath: 'wecom/hook',
      commandPrefix: '#',
    };
    expect(addForm.id).toBe('wecom-2');
    const addResult = validateAndBuildWecomAddPayload(addForm, t);
    expect(addResult).toEqual({
      ok: true,
      payload: {
        action: 'add',
        id: 'wecom-2',
        values: {
          corpId: 'ww123',
          agentId: '1000002',
          agentSecret: 'sec-1',
          token: 'tok-1',
          encodingAESKey: addForm.encodingAESKey,
          webhookPath: '/wecom/hook',
          apiBaseUrl: DEFAULT_WECOM_API_BASE_URL,
          commandPrefix: '#',
        },
      },
    });

    const baseline = createWecomEditBaseline(
      {
        instanceId: 'wecom-inst-1',
        canonicalId: 'wecom:wecom-2',
        endpointId: 'wecom-2',
        revision: 1,
        desiredEnabled: true,
        epoch: 1,
        started: true,
        admitted: true,
      },
      {
        id: 'wecom-2',
        instanceId: 'wecom-inst-1',
        values: {
          corpId: '••••••',
          agentId: '1000002',
          agentSecret: '••••••',
          token: '••••••',
          encodingAESKey: '••••••',
          webhookPath: '/wecom/hook',
          apiBaseUrl: 'https://proxy.example.com',
          commandPrefix: '#',
        },
      },
    );

    expect(baseline.original.corpId).toBe('');
    expect(baseline.original.agentId).toBe('1000002');
    expect(baseline.original.webhookPath).toBe('/wecom/hook');
    expect(baseline.original.apiBaseUrl).toBe('https://proxy.example.com');
    expect(baseline.original.commandPrefix).toBe('#');

    // Mutable update (clear prefix & change webhookPath) does not trigger replace or require secrets
    const updateRes = validateAndBuildWecomEditPayload(
      { ...baseline.original, webhookPath: '/wecom/v2', commandPrefix: '' },
      baseline,
      t,
    );
    expect(updateRes).toEqual({
      ok: true,
      payload: {
        action: 'update',
        instanceId: 'wecom-inst-1',
        values: { webhookPath: '/wecom/v2', commandPrefix: '' },
      },
    });

    // Changing identity (agentId) triggers replace and demands full credentials
    const replaceMissingRes = validateAndBuildWecomEditPayload(
      { ...baseline.original, agentId: '1000009' },
      baseline,
      t,
    );
    expect(replaceMissingRes.ok).toBe(false);
  });
});
