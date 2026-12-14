import { describe, expect, it } from 'vitest';
import { extractFromOutboundPayload } from '../src/extract.js';
import { redactOutboundPayload, redactText } from '../src/redact.js';

describe('content-moderation redactText UTF-16 vs code-point handling', () => {
  it('masks exact banned word after leading emojis without shifting offsets', () => {
    const text = '😀🔥 badword ok';
    const start = text.indexOf('badword');
    const end = start + 'badword'.length;
    expect(redactText(text, [{ start, end }], '*')).toBe('😀🔥 ******* ok');
  });

  it('masks multiple spans interleaved with surrogate-pair emojis', () => {
    const text = '🎉foo🚀bar🎈';
    const fooStart = text.indexOf('foo');
    const barStart = text.indexOf('bar');
    expect(
      redactText(
        text,
        [
          { start: fooStart, end: fooStart + 3 },
          { start: barStart, end: barStart + 3 },
        ],
        '#',
      ),
    ).toBe('🎉###🚀###🎈');
  });

  it('masks an emoji itself when the UTF-16 span covers it', () => {
    const text = 'a😀b';
    expect(redactText(text, [{ start: 1, end: 3 }], '*')).toBe('a*b');
  });

  it('redacts outbound text segments accurately when emojis precede a match', () => {
    const payload = [
      { type: 'text', data: { text: '😀 hello ' } },
      { type: 'text', data: { text: '🚀 secret!' } },
    ];
    const extracted = extractFromOutboundPayload(payload);
    const start = extracted.text.indexOf('secret');
    const end = start + 'secret'.length;
    const redacted = redactOutboundPayload(payload, extracted, {
      maskChar: '*',
      matches: [{ start, end }],
      flaggedImageIndexes: [],
    }) as Array<{ type: string; data: { text: string } }>;
    expect(redacted[0]!.data.text).toBe('😀 hello ');
    expect(redacted[1]!.data.text).toBe('🚀 ******!');
  });
});
