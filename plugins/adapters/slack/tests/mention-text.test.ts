import { describe, expect, it, vi } from 'vitest';
import { slackStreamDelta, withoutSlackBroadcast } from '../src/mention-text.js';
import { formatOutboundWire } from '../src/protocol.js';
import { sendSlackContent } from '../src/slack-outbound.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });
const broadcast = /<!|(?<![a-z\d])@(?:here|channel|everyone)(?![a-z\d])/i;

async function sent(content: unknown): Promise<string> {
  const postMessage = vi.fn(async () => ({ ts: '1.1' }));
  await sendSlackContent({ chat: { postMessage, update: vi.fn() } } as never, { channel: 'C1', content, logger: console as never });
  return JSON.stringify(postMessage.mock.calls);
}

describe('Slack broadcast mentions come from segments', () => {
  it.each([
    ['string', '<!everyone>'],
    ['bare name', [text('请看 @here')]],
    ['styled bare name', [text('_@channel_')]],
    ['adjacent text', [text('<'), text('!here>')]],
    ['markdown', [{ type: 'markdown', data: { content: '**<!subteam^S1>**' } }]],
    ['link', [{ type: 'markdown', data: { content: '[x](!everyone)' } }]],
    ['nested markup', [text('<<*!everyone>>')]],
    ['a long text cut before a name', 'a'.repeat(2900) + '@here'],
    ['a long text cut inside a word', '-'.repeat(2895) + '@herebcd'],
    ['a cut notification', [text('-'.repeat(295) + '@herebcd'), { type: 'keyboard', data: { rows: [[{ label: 'ok', payload: 'p' }]] } }]],
    ['share', [text('x'), { type: 'share', data: { title: '@here', url: 'https://example.com', description: '<!here>' } }]],
  ])('keeps %s readable without notifying', async (_name, payload) => {
    expect(await sent(payload)).not.toMatch(broadcast);
  });

  it('sends mention segments', async () => {
    expect(formatOutboundWire([{ type: 'mention', data: { target: 'U1' } }, text(' a@b.com <https://a.com|A>')]).text)
      .toBe('<@U1> a@b.com <https://a.com|A>');
    expect(await sent([{ type: 'mention', data: { target: 'all' } }, text(' hi')])).toContain('"text":"<!channel> hi"');
  });

  it('leaves addresses, packages and code alone', () => {
    const ordinary = 'https://medium.com/@henry/post `npm i @eslint/js` a@here.com @herenow <https://a.com/@chris|x>';
    expect(withoutSlackBroadcast(ordinary)).toBe(ordinary);
  });

  it('applies the same rule to a text streamed in parts', () => {
    const full = 'a <!here> @channel <@U1> @eslint @everyone';
    const plain = (value: string) => value.replaceAll('\u2060', '');
    for (let size = 1; size <= full.length; size++) {
      let wire = '';
      for (let end = 0; end < full.length; end += size) wire += slackStreamDelta(full.slice(0, end), full.slice(0, end + size));
      expect(wire).not.toMatch(broadcast);
      expect(plain(wire)).toBe(full);
    }
  });
});
