import { describe, expect, it, vi } from 'vitest';
import { avatarField, publicAvatarUrl, SenderProfileCache } from '../src/avatar.js';

describe('publicAvatarUrl', () => {
  it('accepts http(s) addresses only', () => {
    expect(publicAvatarUrl(' https://cdn.example.test/a.png ')).toBe('https://cdn.example.test/a.png');
    expect(publicAvatarUrl('http://i0.hdslb.com/face.jpg')).toBe('http://i0.hdslb.com/face.jpg');
    expect(publicAvatarUrl('javascript:alert(1)')).toBeUndefined();
    expect(publicAvatarUrl('data:image/png;base64,AAAA')).toBeUndefined();
    expect(publicAvatarUrl('/relative.png')).toBeUndefined();
    expect(publicAvatarUrl(42)).toBeUndefined();
    expect(publicAvatarUrl('')).toBeUndefined();
  });

  it('refuses credentials in the address and oversized values', () => {
    expect(publicAvatarUrl('https://user:secret@cdn.example.test/a.png')).toBeUndefined();
    expect(publicAvatarUrl(`https://cdn.example.test/${'a'.repeat(2100)}`)).toBeUndefined();
  });

  it('avatarField spreads only a usable address', () => {
    expect(avatarField('https://cdn.example.test/a.png')).toEqual({ avatar: 'https://cdn.example.test/a.png' });
    expect(avatarField('ftp://x')).toEqual({});
  });
});

describe('SenderProfileCache', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('answers a miss without waiting and serves the looked-up profile afterwards', async () => {
    const lookup = vi.fn(async (userId: string) => ({ name: `name-${userId}`, avatar: `https://cdn.example.test/${userId}.png` }));
    const cache = new SenderProfileCache({ lookup });
    expect(cache.peek('u1')).toBeUndefined();
    expect(cache.peek('u1')).toBeUndefined();
    await flush();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(cache.peek('u1')).toEqual({ name: 'name-u1', avatar: 'https://cdn.example.test/u1.png' });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('drops unsafe avatars and remembers failures for failureTtlMs', async () => {
    let now = 0;
    const lookup = vi.fn(async (userId: string) => {
      if (userId === 'boom') throw new Error('no scope');
      return { name: ' Bob ', avatar: 'javascript:alert(1)' };
    });
    const cache = new SenderProfileCache({ lookup, failureTtlMs: 1_000, now: () => now });
    cache.peek('bob');
    cache.peek('boom');
    await flush();
    expect(cache.peek('bob')).toEqual({ name: 'Bob' });
    expect(cache.peek('boom')).toBeUndefined();
    await flush();
    expect(lookup).toHaveBeenCalledTimes(2);
    now = 1_001;
    cache.peek('boom');
    await flush();
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('keeps serving a stale profile while refreshing, and keeps it when the refresh fails', async () => {
    let now = 0;
    let fail = false;
    const lookup = vi.fn(async () => {
      if (fail) throw new Error('down');
      return { name: 'Alice', avatar: 'https://cdn.example.test/a.png' };
    });
    const cache = new SenderProfileCache({ lookup, ttlMs: 1_000, failureTtlMs: 100, now: () => now });
    cache.peek('a');
    await flush();
    now = 1_500;
    fail = true;
    expect(cache.peek('a')).toEqual({ name: 'Alice', avatar: 'https://cdn.example.test/a.png' });
    await flush();
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(cache.peek('a')).toEqual({ name: 'Alice', avatar: 'https://cdn.example.test/a.png' });
    await flush();
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('never writes back a lookup started before clear()', async () => {
    let release!: () => void;
    const lookup = vi.fn(() => new Promise<{ name: string }>((resolve) => { release = () => resolve({ name: 'old' }); }));
    const cache = new SenderProfileCache({ lookup });
    cache.peek('u');
    cache.clear();
    release();
    await flush();
    await flush();
    expect(cache.peek('u')).toBeUndefined();
  });

  it('ignores an empty user id', () => {
    const lookup = vi.fn(async () => ({ name: 'x' }));
    expect(new SenderProfileCache({ lookup }).peek('')).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
  });
});
