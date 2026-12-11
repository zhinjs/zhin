import { afterEach, describe, expect, it, vi } from 'vitest';
import { componentHostToken, type ComponentHost, type RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import type { ConversationRef } from '@zhin.js/im-contract';
import { renderTemplatePaths } from '@zhin.js/kernel';

const { execFileMock, execFileSyncMock } = vi.hoisted(() => ({
  execFileMock: vi.fn(),
  execFileSyncMock: vi.fn(() => {
    throw new Error('execFileSync must not be called during outbound rendering');
  }),
}));

vi.mock('node:child_process', () => ({
  execFile: execFileMock,
  execFileSync: execFileSyncMock,
}));

import { OutboundRenderer } from '../../src/plugin-runtime/im/outbound-renderer.js';

const rootId = 'plugin:root';
const requester = 'plugin:test' as never;
const conversation: ConversationRef = {
  endpoint: { id: 'sandbox:default', adapter: 'sandbox' },
  kind: 'group',
  id: 'test-channel-1',
};

function snapshotWithHost(): RuntimeSnapshot {
  const host: ComponentHost = { compileTemplate: (text, ctx) => renderTemplatePaths(text, { ...ctx }) };
  return {
    root: rootId,
    projections: new Map(),
    resources: new Map([[rootId, new Map([[componentHostToken.id, host]])]]),
  } as unknown as RuntimeSnapshot;
}

describe('OutboundRenderer CLI version resolution', () => {
  const originalUserAgent = process.env.npm_config_user_agent;

  afterEach(() => {
    if (originalUserAgent === undefined) delete process.env.npm_config_user_agent;
    else process.env.npm_config_user_agent = originalUserAgent;
    execFileMock.mockReset();
    execFileSyncMock.mockClear();
  });

  it('ignores npm/? in npm_config_user_agent and warms CLI versions asynchronously without blocking', async () => {
    const pendingCallbacks: Array<{ bin: string; cb: (err: Error | null, stdout: string) => void }> = [];
    execFileMock.mockImplementation((bin: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
      pendingCallbacks.push({ bin, cb });
    });

    process.env.npm_config_user_agent = 'pnpm/9.0.2 npm/? node/v22.19.0 darwin arm64';
    const renderer = new OutboundRenderer();

    // Must return immediately without waiting for child_process and never emit `?`.
    const first = await renderer.render('pnpm=${runtime.pnpm}|npm=${runtime.npm}', {
      requester,
      snapshot: snapshotWithHost(),
      conversation,
    });
    expect(first).toBe('pnpm=9.0.2|npm=${runtime.npm}');
    expect(execFileSyncMock).not.toHaveBeenCalled();
    expect(pendingCallbacks.map((item) => item.bin)).toEqual(['npm']);

    // Once the background probe settles, subsequent renders receive the cached version.
    pendingCallbacks[0]!.cb(null, '10.8.2\n');
    await Promise.resolve();

    const second = await renderer.render('pnpm=${runtime.pnpm}|npm=${runtime.npm}', {
      requester,
      snapshot: snapshotWithHost(),
      conversation,
    });
    expect(second).toBe('pnpm=9.0.2|npm=10.8.2');
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });
});
