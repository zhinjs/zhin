import { describe, expect, it } from 'vitest';
import { parseDanmaku } from '../src/protocol.js';

describe('bilibili live danmaku avatar', () => {
  const meta = (extra: unknown) => [0, 1, 25, 16777215, 1_700_000_000_000, 0, 0, '', 0, 0, 0, '', 0, '{}', '{}', extra];
  it('reads info[0][15].user.base.face as https', () => {
    const danmaku = parseDanmaku({ cmd: 'DANMU_MSG', info: [
      meta({ extra: '{"id_str":"d1"}', user: { uid: 9, base: { name: 'viewer', face: 'http://i0.hdslb.com/bfs/face/v.jpg' } } }),
      'hello', [9, 'viewer'],
    ] });
    expect(danmaku).toMatchObject({ id: 'd1', uid: '9', face: 'https://i0.hdslb.com/bfs/face/v.jpg' });
  });

  it('has no face on old frames', () => {
    const danmaku = parseDanmaku({ cmd: 'DANMU_MSG', info: [meta(undefined), 'hello', [9, 'viewer']] });
    expect(danmaku).not.toHaveProperty('face');
  });
});
