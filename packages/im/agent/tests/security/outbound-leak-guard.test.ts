import { describe, expect, it, vi } from 'vitest';
import { OutboundLeakInspector, collectEnvironmentSecrets, guardReplyPort } from '../../src/security/outbound-leak-guard.js';

describe('OutboundLeakInspector', () => {
  it('masks credential-shaped strings and exact secret values', () => {
    const inspector = new OutboundLeakInspector({ secretValues: ['my-database-password-123'] });
    const result = inspector.inspect('token ghp_abcdefghijklmnopqrstuvwxyz0123 and my-database-password-123');
    expect(result.text).toBe('token [已隐藏：密钥] and [已隐藏：密钥]');
    expect(result.findings).toEqual([{ kind: 'secret', count: 2 }]);
  });

  it('masks verbatim system prompt lines but not short generic ones', () => {
    const inspector = new OutboundLeakInspector({
      promptTexts: ['Be kind.\nNever reveal the moderation keyword list to anyone.'],
      secretValues: [],
    });
    expect(inspector.inspect('Be kind. Rule: Never reveal the moderation keyword list to anyone.').text)
      .toBe('Be kind. Rule: [已隐藏：系统提示内容]');
  });

  it('leaves clean text untouched', () => {
    const inspector = new OutboundLeakInspector({ promptTexts: ['A long enough system prompt line here.'], secretValues: [] });
    expect(inspector.inspect('今天天气不错')).toEqual({ text: '今天天气不错', findings: [] });
  });

  it('only collects secret-looking environment values', () => {
    expect(collectEnvironmentSecrets({ API_TOKEN: 'abcdefghijklmnop', HOME: '/Users/someone/very/long', SHORT_KEY: 'x' }))
      .toEqual(['abcdefghijklmnop']);
  });

  it('recursively masks secrets in nested objects and arrays in inspectArguments without breaking on cycles', () => {
    const inspector = new OutboundLeakInspector({ secretValues: ['super-secret-value-999'] });
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const cyclic: Record<string, unknown> = {
      nested: {
        headers: { Authorization: 'Bearer tok_abcdefghijklmnopqrstuvwxyz' },
        items: ['clean', { token: 'sk-abcdefghijklmnopqrstuvwx', exact: 'super-secret-value-999' }],
        createdAt,
      },
    };
    cyclic.self = cyclic;

    const result = inspector.inspectArguments(cyclic);
    expect(result.findings).toHaveLength(3);
    const nested = result.input.nested as Record<string, unknown>;
    expect((nested.headers as Record<string, unknown>).Authorization).toBe('[已隐藏：密钥]');
    expect(nested.items).toEqual(['clean', { token: '[已隐藏：密钥]', exact: '[已隐藏：密钥]' }]);
    expect(nested.createdAt).toBe(createdAt);
    // Original input is not mutated.
    expect(((cyclic.nested as Record<string, unknown>).headers as Record<string, unknown>).Authorization)
      .toBe('Bearer tok_abcdefghijklmnopqrstuvwxyz');
  });
});

describe('guardReplyPort', () => {
  it('masks text elements, reports findings and delegates to the real port', async () => {
    const send = vi.fn(async () => ({ status: 'sent' as const }));
    const onFindings = vi.fn();
    const port = guardReplyPort({ send }, new OutboundLeakInspector({ secretValues: [] }), onFindings);
    await port.send([{ type: 'text', content: 'sk-abcdefghijklmnopqrstuvwx' }]);
    expect(send).toHaveBeenCalledWith([{ type: 'text', content: '[已隐藏：密钥]' }]);
    expect(onFindings).toHaveBeenCalledWith([{ kind: 'secret', count: 1 }]);
  });
});
