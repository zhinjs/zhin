import { describe, expect, it, vi } from 'vitest';
import { formatOutboundBody, parseXmlMessage } from '../src/protocol.js';

describe('wecom protocol audit regressions', () => {
  it('parses XML CDATA containing brackets, JSON arrays, Markdown links, and newlines', () => {
    const content = 'Check [docs](https://example.com) and {"arr":[1,2]}\nline 2';
    const xml = `<xml>
      <ToUserName><![CDATA[corp_1]]></ToUserName>
      <FromUserName><![CDATA[user_1]]></FromUserName>
      <CreateTime>1700000000</CreateTime>
      <MsgType><![CDATA[text]]></MsgType>
      <Content><![CDATA[${content}]]></Content>
      <MsgId>123456</MsgId>
    </xml>`;

    const parsed = parseXmlMessage(xml);
    expect(parsed).not.toBeNull();
    expect(parsed?.Content).toBe(content);
    expect(parsed?.CreateTime).toBe(1700000000);
  });

  it('uses Unix seconds as CreateTime fallback when CreateTime is missing', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_123_456);
    try {
      const xml = `<xml>
        <ToUserName><![CDATA[corp_1]]></ToUserName>
        <FromUserName><![CDATA[user_1]]></FromUserName>
        <MsgType><![CDATA[text]]></MsgType>
        <Content><![CDATA[hello]]></Content>
      </xml>`;
      const parsed = parseXmlMessage(xml);
      expect(parsed?.CreateTime).toBe(1_700_000_123);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('encodes canonical mention segments in outbound text', () => {
    const body = formatOutboundBody([
      { type: 'mention', data: { target: 'alice' } },
      { type: 'text', data: { text: ' hello' } },
    ]);
    expect(body).toEqual({
      msgtype: 'text',
      data: { content: '<@alice> hello' },
    });
  });
});
