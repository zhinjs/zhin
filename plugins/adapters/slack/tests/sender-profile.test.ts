import { describe, expect, it, vi } from 'vitest';
import { readSlackSenderProfile } from '../src/self-profile.js';

describe('slack sender profile', () => {
  it('reads display name and a small avatar from users.info', async () => {
    const info = vi.fn(async () => ({ ok: true, user: { id: 'U1', name: 'alice', profile: { display_name: 'Alice', image_72: 'https://avatars.slack-edge.com/a_72.png' } } }));
    const profile = await readSlackSenderProfile({ users: { info } } as never, 'U1', new AbortController().signal);
    expect(info).toHaveBeenCalledWith({ user: 'U1' });
    expect(profile).toEqual({ name: 'Alice', avatar: 'https://avatars.slack-edge.com/a_72.png' });
  });

  it('answers nothing for another user', async () => {
    const info = vi.fn(async () => ({ ok: true, user: { id: 'U2' } }));
    expect(await readSlackSenderProfile({ users: { info } } as never, 'U1', new AbortController().signal)).toBeUndefined();
  });
});
