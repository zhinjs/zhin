import { parseEvent, parseInbound, ProtocolError, ProtocolVersionError } from '../src/protocol.js';

describe('content-hub protocol parsing', () => {
  it('parses hello with platforms, timezone and dropped events', () => {
    const message = parseInbound(JSON.stringify({ v: 1, type: 'hello', client: 'postdeck', version: '0.4.18', timezone: 'Asia/Shanghai',
      events: { nextSeq: 5, oldestUnacked: 2, dropped: 3 },
      platforms: [{ id: 'cnblogs', name: '博客园', login: 'logged-in', autoPublish: true }, { name: 'no id' }] }));
    expect(message).toEqual({ type: 'hello', hello: { client: 'postdeck', version: '0.4.18', timezone: 'Asia/Shanghai', droppedEvents: 3,
      platforms: [{ id: 'cnblogs', name: '博客园', login: 'logged-in', autoPublish: true }] } });
  });

  it('rejects other protocol versions with a version error', () => {
    expect(() => parseInbound(JSON.stringify({ v: 2, type: 'hello' }))).toThrow(ProtocolVersionError);
    expect(() => parseInbound('not json')).toThrow(ProtocolError);
    expect(() => parseInbound(JSON.stringify({ v: 1, type: 'shell' }))).toThrow('未知消息类型');
  });

  it('keeps millisecond times and converts ISO strings', () => {
    expect(parseEvent({ id: 'a', kind: 'run.published', time: 1_797_310_812_000 }, 'postdeck').time).toBe(1_797_310_812_000);
    expect(parseEvent({ id: 'a', kind: 'run.published', time: '2026-12-15T09:00:12+08:00' }, 'postdeck').time).toBe(Date.parse('2026-12-15T01:00:12Z'));
  });

  it('sanitises untrusted fields', () => {
    const event = parseEvent({ id: 'e1', kind: 'run.failed', level: 'panic', title: 'a\nb\u0000c', url: 'javascript:alert(1)',
      reason: 'x'.repeat(600), source: { tag: 'clip-1', evil: 1 },
      actions: [{ label: '打开', url: 'https://example.com/p' }, { label: '重来', command: { name: 'run.retry', args: { runId: 'r1' } } },
        { label: '坏', command: { name: 'rm -rf' } }, { label: '坏链接', url: 'file:///etc/passwd' }] }, 'postdeck');
    expect(event.level).toBe('normal');
    expect(event.title).toBe('a b c');
    expect(event.url).toBeUndefined();
    expect(event.reason).toHaveLength(500);
    expect(event.source).toEqual({ tag: 'clip-1' });
    expect(event.actions).toEqual([{ label: '打开', url: 'https://example.com/p' }, { label: '重来', command: { name: 'run.retry', args: { runId: 'r1' } } }]);
  });

  it('requires id and a well-formed kind', () => {
    expect(() => parseEvent({ kind: 'run.failed' }, 'postdeck')).toThrow('缺少 id');
    expect(() => parseEvent({ id: 'x', kind: 'Run Failed' }, 'postdeck')).toThrow('kind 不合法');
  });
});
