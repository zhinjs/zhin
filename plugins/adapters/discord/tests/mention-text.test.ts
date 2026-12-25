import { describe, expect, it } from 'vitest';
import { toMessageCreateOptions } from '../src/gateway.js';
import { formatOutboundBody } from '../src/protocol.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });
const options = (payload: unknown) => toMessageCreateOptions(formatOutboundBody(payload));

describe('Discord broadcast mentions come from segments', () => {
  it.each([
    ['string', '@everyone'],
    ['text', [text('@here <@&9>')]],
    ['markdown', [{ type: 'markdown', data: { content: '@everyone' } }]],
    ['user mention', [{ type: 'mention', data: { target: '42' } }, text('@everyone')]],
  ])('notifies at most users for %s', async (_name, payload) => {
    expect((await options(payload)).allowedMentions).toEqual({ parse: ['users'], repliedUser: true });
  });

  it('notifies everyone or a role when a segment names them', async () => {
    expect(await options([{ type: 'mention', data: { target: 'all' } }, text(' hi')])).toEqual({
      content: '@everyone hi', allowedMentions: { parse: ['users', 'everyone'], repliedUser: true },
    });
    expect(await options([{ type: 'role_mention', data: { id: '9' } }])).toEqual({
      content: '<@&9>', allowedMentions: { parse: ['users'], roles: ['9'], repliedUser: true },
    });
  });
});
