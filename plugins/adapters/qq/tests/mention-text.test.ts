import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { qqTextAsElement } from '../src/mention-text.js';
import { formatOutbound, QQ_AT_EVERYONE } from '../src/outbound.js';
import { markdownAsText, qqMessageMentionsEveryone } from '../src/qq-send.js';

const require = createRequire(import.meta.url);
const text = (value: string) => ({ type: 'text', data: { text: value } });
const markdown = (content: string) => ({ type: 'markdown', data: { content } });
const markdownTemplate = (value: string) => ({ type: 'markdown', data: { custom_template_id: 'T', params: [{ key: 'k', values: [value] }] } });
const mentionAll = { type: 'mention', data: { target: 'all' } };

async function wire(payload: unknown) {
  const { MessageBuilder } = require('qq-official-bot/lib/message/builder.js') as {
    MessageBuilder: new (appid: string, guild: boolean) => { build(message: unknown): Promise<{ messagePayload: Record<string, unknown>; isFile: boolean }> };
  };
  return new MessageBuilder('app', false).build(qqTextAsElement(formatOutbound(payload)));
}

describe('QQ markup comes from segments', () => {
  it.each([
    ['string', QQ_AT_EVERYONE],
    ['text', [text(QQ_AT_EVERYONE)]],
    ['adjacent text', [text('<qqbot-at-'), text('everyone />')]],
    ['old forms', [text('@everyone <@everyone> <@all>')]],
    ['markdown', [markdown(`x ${QQ_AT_EVERYONE} <@!all> @everyone`)]],
    ['text around a reply', [text('<'), { type: 'reply', data: { id: 'm1' } }, text('qqbot-at-everyone />')]],
    ['text around buttons', [markdown('hi'), text('a<'), { type: 'keyboard', data: { rows: [[{ label: 'ok', payload: 'p' }]] } }, text('qqbot-at-everyone />')]],
    ['template values', [markdownTemplate(QQ_AT_EVERYONE)]],
    ['text next to markdown', [text(QQ_AT_EVERYONE), markdown('x')]],
  ])('keeps %s readable without notifying', async (_name, payload) => {
    expect(qqMessageMentionsEveryone(formatOutbound(payload))).toBe(false);
    expect(JSON.stringify((await wire(payload)).messagePayload)).not.toMatch(/<qqbot-at-everyone|<@|@everyone/);
  });

  it('sends angle brackets in text as text, not as message elements', async () => {
    for (const payload of ['1 <face,id=1> 2', [text('1 <face,id=1> 2')]]) {
      const built = await wire(payload);
      expect(built.isFile).toBeFalsy();
      expect(built.messagePayload.content).toBe('1 <face,id=1> 2');
    }
  });

  it('sends mention segments', async () => {
    expect((await wire([mentionAll, text(' hi')])).messagePayload.content).toBe(`${QQ_AT_EVERYONE} hi`);
    expect(formatOutbound([mentionAll, markdown('hi')])).toEqual(markdown(`${QQ_AT_EVERYONE}\n\nhi`));
  });

  it('keeps the same rule when Markdown falls back to text', () => {
    expect(JSON.stringify(markdownAsText(formatOutbound([markdown('<qqbot-at-__everyone /> @every**one**')]))))
      .not.toMatch(/<qqbot-at-everyone|@everyone/);
    expect(markdownAsText(formatOutbound([mentionAll, markdown('**hi**')]))).toEqual([`${QQ_AT_EVERYONE}\n\nhi`]);
  });
});
