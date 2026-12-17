import { endpointKindCapabilities } from '../src/adapter-index.js';

describe('endpointKindCapabilities reaction view', () => {
  it('follows the profile reaction scopes, not the profile-implied operation, when the profile declares reactions', () => {
    const kinds = endpointKindCapabilities(
      { default: { actions: { reaction: { scopes: ['group'] } } } },
      ['recall', 'reaction'],
    );
    expect(kinds.group?.reaction).toBe(true);
    expect(kinds.private?.reaction).toBe(false);
    expect(kinds.channel?.reaction).toBe(false);
  });

  it('falls back to declared operations for a profile that never mentions reactions', () => {
    const kinds = endpointKindCapabilities({ default: { delivery: { send: true } } }, ['reaction']);
    expect(kinds.private?.reaction).toBe(true);
    expect(kinds.group?.reaction).toBe(true);
  });
});
