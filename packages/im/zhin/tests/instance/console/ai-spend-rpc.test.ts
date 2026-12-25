import { describe, expect, it, vi } from 'vitest';
import { AssistantStatus } from '../../../src/instance/console/assistant-status.js';
import { AI_SPEND_PERMISSION } from '../../../src/instance/console/ai-spend-rpc.js';

const signal = new AbortController().signal;

describe('plugin.root.ai-spend', () => {
  it('is a read-only query behind control:read, disabled until a ledger is bound', async () => {
    const status = new AssistantStatus();
    const method = status.consoleRpc.methods.get('ai-spend')!;
    expect(method).toMatchObject({ readOnly: true, requiredPermissions: [AI_SPEND_PERMISSION] });
    expect(AI_SPEND_PERMISSION).toBe('control:read');
    expect(await method.handler({} as never, { signal })).toEqual({ enabled: false });
    const read = vi.fn(async () => ({ enabled: true, currency: 'CNY' }));
    status.bindAiSpend(read);
    expect(await method.handler({ from: '2026-12-01', to: '2026-12-31' } as never, { signal })).toEqual({ enabled: true, currency: 'CNY' });
    expect(read).toHaveBeenCalledWith({ from: '2026-12-01', to: '2026-12-31' });
  });

  it.each([{ from: '2026-02-30' }, { to: 5 }, { from: '2026-12-02', to: '2026-12-01' }])('rejects %j', async input => {
    const method = new AssistantStatus().consoleRpc.methods.get('ai-spend')!;
    await expect(Promise.resolve(method.handler(input as never, { signal }))).rejects.toMatchObject({ code: 'invalid_input' });
  });
});
