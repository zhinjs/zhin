import { describe, expect, it } from 'vitest';
import { discordDisplayAvatar, discordUserAvatarUrl, interactionToInboundMessage } from '../src/protocol.js';

describe('discord sender avatar', () => {
  it('builds CDN addresses from the avatar hash, animated hashes as gif', () => {
    const hash = 'a'.repeat(32);
    expect(discordUserAvatarUrl({ id: '80351110224678912', avatar: hash }))
      .toBe(`https://cdn.discordapp.com/avatars/80351110224678912/${hash}.png?size=128`);
    expect(discordUserAvatarUrl({ id: '80351110224678912', avatar: `a_${hash}` }))
      .toBe(`https://cdn.discordapp.com/avatars/80351110224678912/a_${hash}.gif?size=128`);
  });

  it('falls back to the default avatar Discord shows', () => {
    expect(discordUserAvatarUrl({ id: '80351110224678912', avatar: null, discriminator: '0' }))
      .toBe(`https://cdn.discordapp.com/embed/avatars/${Number((80351110224678912n >> 22n) % 6n)}.png`);
    expect(discordUserAvatarUrl({ id: '1', avatar: null, discriminator: '1337' })).toBe('https://cdn.discordapp.com/embed/avatars/2.png');
    expect(discordUserAvatarUrl({ id: 'not-a-snowflake' })).toBeUndefined();
    expect(discordUserAvatarUrl({ id: '1', avatar: '../../x' })).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
  });

  it('slash-command interactions carry the author avatar', () => {
    const hash = 'b'.repeat(32);
    const message = interactionToInboundMessage({
      id: '9', channel_id: '7', guild_id: '5', data: { name: 'ping' },
      member: { user: { id: '42', username: 'neo', avatar: hash }, roles: [] },
    });
    expect(message.authorAvatar).toBe(`https://cdn.discordapp.com/avatars/42/${hash}.png?size=128`);
  });

  it('reads discord.js displayAvatarURL only when it returns https', () => {
    expect(discordDisplayAvatar({ displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/x.png' }))
      .toBe('https://cdn.discordapp.com/avatars/1/x.png');
    expect(discordDisplayAvatar({ displayAvatarURL: () => { throw new Error('partial'); } })).toBeUndefined();
    expect(discordDisplayAvatar({})).toBeUndefined();
  });
});
