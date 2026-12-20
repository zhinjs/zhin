import { formatOutboundSegments } from '../src/protocol.js';
it.each(['markdown', 'keyboard'])('rejects unsupported %s before wire sending', type => {
  expect(() => formatOutboundSegments([{ type: 'text', data: { text: 'probe' } }, { type, data: { content: 'sample' } }])).toThrow(expect.objectContaining({ code: 'unsupported_operation', disposition: 'not_sent' }));
});
it('maps canonical share title/description/url to standard OneBot11 fields', () => {
  expect(formatOutboundSegments([{ type: 'share', data: { url: 'https://zhin.dev', title: 'Zhin', description: '描述', image: 'https://zhin.dev/image.png' } }])).toEqual([{ type: 'share', data: { url: 'https://zhin.dev', title: 'Zhin', content: '描述', image: 'https://zhin.dev/image.png' } }]);
});

it.each(['audio', 'artist', 'duration', 'config'])('keeps the standard share when it carries %s metadata', key => {
  expect(formatOutboundSegments([{ type: 'text', data: { text: 'marker' } }, { type: 'share', data: { url: 'https://example.com', title: 'share', [key]: key === 'duration' ? 1 : key === 'config' ? { appid: 1 } : 'value' } }])[1])
    .toMatchObject({ type: 'share', data: { url: 'https://example.com' } });
});

it('reads a music share as 「🎵 song - artist」 with its cover', () => {
  expect(formatOutboundSegments([{ type: 'share', data: { url: 'https://music.example/1', title: '晴天', artist: '周杰伦', description: '周杰伦', image: 'https://music.example/c.jpg', audio: 'https://music.example/1.mp3' } }]))
    .toEqual([{ type: 'share', data: { url: 'https://music.example/1', title: '🎵 晴天 - 周杰伦', image: 'https://music.example/c.jpg' } }]);
});
