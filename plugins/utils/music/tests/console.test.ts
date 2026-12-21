import { describe, expect, it } from 'vitest';
import { CredentialStore, createInMemoryCredentialDb } from '../src/credential-store.js';
import { createMusicConsoleRpc } from '../src/console.js';
import page, { meta } from '../pages/index/index.js';

function setup() {
  const credentials = new CredentialStore(createInMemoryCredentialDb());
  const rpc = createMusicConsoleRpc(credentials);
  const call = { signal: new AbortController().signal, runtime: { owner: 'root/music', generation: 1, operator: true } as never };
  const invoke = async (method: string, input: Record<string, unknown> = {}) =>
    await rpc.methods.get(method)!.handler(input as never, call) as Record<string, unknown>;
  return { credentials, invoke };
}

describe('music Console RPC', () => {
  it('shows sign-in state without the cookie, saves a pasted cookie and signs out', async () => {
    const { credentials, invoke } = setup();
    expect(await invoke('status')).toEqual({
      signedInCount: 0,
      accounts: [
        { source: 'qq', state: 'signed-out', updatedAt: '', otherKeys: '' },
        { source: 'netease', state: 'signed-out', updatedAt: '', otherKeys: '' },
      ],
    });
    expect(await invoke('set-cookie', { source: 'netease', cookie: '  MUSIC_U=secret  ' })).toEqual({ ok: true });
    expect(await credentials.get('netease', 'cookie')).toBe('MUSIC_U=secret');
    const status = await invoke('status');
    expect(status.signedInCount).toBe(1);
    expect(JSON.stringify(status)).not.toContain('secret');
    expect((status.accounts as Record<string, unknown>[])[1]).toMatchObject({ state: 'signed-in' });
    expect((status.accounts as Record<string, unknown>[])[1]!.updatedAt).not.toBe('');

    expect(await invoke('sign-out', { source: 'netease' })).toEqual({ ok: true });
    expect(await credentials.get('netease', 'cookie')).toBeNull();
    await expect(invoke('sign-out', { source: 'netease' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects other platforms and empty cookies', async () => {
    const { invoke } = setup();
    await expect(invoke('set-cookie', { source: 'kugou', cookie: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(invoke('set-cookie', { source: 'qq', cookie: '   ' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(invoke('set-cookie', { source: 'qq', cookie: 'x'.repeat(16_385) })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('declares the page with write actions behind music:write', () => {
    expect(meta).toMatchObject({ requiredPermissions: ['music:read'] });
    const spec = (page as unknown as { spec: { sections: readonly { rowActions?: readonly { name: string }[] }[] } }).spec;
    expect(spec.sections[0]!.rowActions!.map((action) => action.name)).toEqual(['set-cookie', 'sign-out']);
    const rpc = createMusicConsoleRpc(new CredentialStore(createInMemoryCredentialDb()));
    expect(rpc.methods.get('status')!.requiredPermissions).toEqual(['music:read']);
    expect(rpc.methods.get('set-cookie')!.requiredPermissions).toEqual(['music:write']);
    expect(rpc.methods.get('sign-out')!.requiredPermissions).toEqual(['music:write']);
    expect(rpc.permissions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'music:write', level: 'manage' })]));
  });
});
