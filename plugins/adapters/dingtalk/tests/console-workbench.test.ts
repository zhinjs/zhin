import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SnapshotStore,
  createCapabilitySlot,
  featureId,
  rootPluginId,
  type PluginConsoleRpcCall,
  type RuntimeSnapshot,
  type TokenId,
} from 'zhin.js';
import {
  AdapterIndex,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
} from 'zhin.js/adapter';
import { createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { DingTalkAdapter } from '../src/adapter.js';
import { createDingtalkConsoleRpc } from '../src/console.js';
import { dingtalkConsoleSpec } from '../src/console-spec.js';
import { resolveDingTalkConfig } from '../src/protocol.js';

describe('dingtalk console workbench backend & contracts', () => {
  it('declares complete DingTalk configuration fields in console-spec and handles empty optional resets in protocol', () => {
    const keys = dingtalkConsoleSpec.fields.map((f) => f.key);
    expect(keys).toEqual([
      'appKey',
      'appSecret',
      'robotCode',
      'mode',
      'webhookPath',
      'apiBaseUrl',
      'cardTemplateId',
      'cardButtonCount',
    ]);

    const resolved = resolveDingTalkConfig({
      id: 'bot-1',
      appKey: 'ding-key',
      appSecret: 'ding-secret',
      mode: 'stream',
      webhookPath: 'custom-hook',
      apiBaseUrl: '   ',
      cardTemplateId: '   ',
    });
    expect(resolved.mode).toBe('stream');
    expect(resolved.webhookPath).toBe('/custom-hook');
    expect(resolved.apiBaseUrl).toBe('https://oapi.dingtalk.com');
    expect(resolved.cardTemplateId).toBeUndefined();
    expect(resolved.cardButtonCount).toBe(2);
  });

  it('supports createDingtalkConsoleRpc status, stream/webhook mode updates, commandPrefix clearing, and CAS revision', async () => {
    const root = rootPluginId();
    const repository = new MemoryDesiredRepository();
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok', access_token: 'tok', expires_in: 7200 }),
      json: async () => ({ errcode: 0, errmsg: 'ok', access_token: 'tok', expires_in: 7200 }),
    });
    const slot = createCapabilitySlot({
      owner: root,
      feature: featureId('zhin.adapter'),
      localName: 'dingtalk',
      source: '/fixture/adapters/dingtalk/index.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: (context) => new DingTalkAdapter(context, { fetch: mockFetch }),
      }),
    });
    const snapshot: RuntimeSnapshot = {
      generation: 1,
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-dingtalk', packageRoot: '/fixture', children: [] }]]),
      config: new Map([[root, { endpoints: [] }]]),
      capabilities: new Map([[slot.id, slot]]),
      projections: new Map(),
      resources: new Map([[root, new Map<TokenId, unknown>([[endpointEventGatewayToken.id, createTestEndpointEventGateway({ receive: async () => ({ handled: true }) })]])]]),
    };
    const index = await AdapterIndex.create([slot], snapshot, new AbortController().signal, { repository });
    await index.activate(new AbortController().signal);
    const { generation: _gen, ...storeState } = snapshot;
    const store = new SnapshotStore({ ...storeState, projections: new Map([[featureId('zhin.adapter'), index]]) });
    index.open();

    const rpc = createDingtalkConsoleRpc({ has: () => false, use: () => { throw new Error('unused'); } }, () => ({}));
    const call: PluginConsoleRpcCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: root,
        generation: 1,
        operator: true,
        project: (id) => (id === adapterFeatureId ? index.forOwner(root) : undefined) as never,
      },
    };

    try {
      const initial = await rpc.methods.get('status')!.handler({}, call) as { runtime: { revision: number | null; mutableFields: string[] } };
      expect(initial.runtime.mutableFields).toEqual(
        expect.arrayContaining([
          'appSecret',
          'mode',
          'webhookPath',
          'apiBaseUrl',
          'cardTemplateId',
          'cardButtonCount',
          'commandPrefix',
        ]),
      );

      // Add a Stream bot
      const added = await rpc.methods.get('endpoint-add')!.handler({
        id: 'ding-main',
        values: {
          appKey: 'ding-synthetic-key',
          appSecret: 'ding-synthetic-secret',
          robotCode: 'ding-synthetic-robot',
          mode: 'stream',
          webhookPath: '/dingtalk/main',
          commandPrefix: '/',
          cardButtonCount: '3',
        },
        expectedGeneration: 1,
        expectedRevision: initial.runtime.revision,
      }, call) as { runtime: { revision: number | null; endpoints: Array<{ instanceId: string }> } };

      const instanceId = added.runtime.endpoints[0]!.instanceId;

      // Stale revision rejected
      await expect(rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        id: 'ding-main',
        values: { mode: 'webhook' },
        expectedGeneration: 1,
        expectedRevision: 99,
      }, call)).rejects.toMatchObject({ code: 'conflict' });

      // In-place update of mode, webhookPath, commandPrefix='' and cardButtonCount
      const updated = await rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        id: 'ding-main',
        values: {
          mode: 'webhook',
          webhookPath: '/dingtalk/hook-v2',
          apiBaseUrl: 'https://proxy.example.com',
          cardButtonCount: '4',
          commandPrefix: '',
        },
        expectedGeneration: 1,
        expectedRevision: added.runtime.revision,
      }, call) as { runtime: { revision: number | null } };

      const view = await rpc.methods.get('status')!.handler({}, call) as {
        configured: Array<{ id: string; values: Record<string, string> }>;
      };
      expect(view.configured[0]?.values).toMatchObject({
        appKey: '••••••',
        appSecret: '••••••',
        mode: 'webhook',
        webhookPath: '/dingtalk/hook-v2',
        apiBaseUrl: 'https://proxy.example.com',
        cardButtonCount: '4',
      });
      expect(JSON.stringify(view)).not.toContain('ding-synthetic-secret');

      // Remove cleanly
      await rpc.methods.get('endpoint-remove')!.handler({
        instanceId,
        expectedGeneration: 1,
        expectedRevision: updated.runtime.revision,
      }, call);

      const finalStatus = await rpc.methods.get('status')!.handler({}, call) as { configured: unknown[] };
      expect(finalStatus.configured).toHaveLength(0);
    } finally {
      await store.close();
      await index.stop();
    }
  });

  it('pages/index custom TSX workbench satisfies contract, security, RPC, and non-colliding keyword rules', () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const indexTsx = readFileSync(path.join(pagesDir, 'index.tsx'), 'utf8');
    const workbenchTs = readFileSync(path.join(pagesDir, 'workbench.ts'), 'utf8');
    const guideTsx = readFileSync(path.join(pagesDir, 'OnboardingGuidePanel.tsx'), 'utf8');
    const dialogsTsx = readFileSync(path.join(pagesDir, 'AccountDialogs.tsx'), 'utf8');
    const listTsx = readFileSync(path.join(pagesDir, 'AccountList.tsx'), 'utf8');
    const combined = [indexTsx, workbenchTs, guideTsx, dialogsTsx, listTsx].join('\n');

    expect(indexTsx).not.toContain('AdapterConsolePage');
    expect(indexTsx).toContain('requiredPermissions');
    expect(indexTsx).not.toMatch(/\bsection\s*:/);
    expect(indexTsx).toContain("'zh-CN'");
    expect(indexTsx).toContain('en:');
    expect(combined).toContain('res.text()');
    expect(combined).toContain('JSON.parse');
    expect(combined).toContain('handleUnauthorized');
    expect(combined).toContain('useLocale');
    expect(combined).toContain('resolvePluginId');
    expect(combined).toContain('/scope/');
    expect(combined).not.toContain('Math.random');
    expect(guideTsx).toContain('buildWebhookUrl');
    expect(dialogsTsx).toContain('prefill');
  });
});
