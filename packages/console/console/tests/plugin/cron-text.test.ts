import { describe, expect, it } from 'vitest';
import { describeCron, evaluateDeclarativeValue, isDeclarativeValueExpr } from '../../src/plugin/index.js';

describe('$cron value expression', () => {
  it('reads common cron shapes in plain words', () => {
    expect(describeCron('0 */5 * * * *', 'zh-CN')).toBe('每 5 分钟');
    expect(describeCron('*/10 * * * *', 'en')).toBe('Every 10 minutes');
    expect(describeCron('0 0 */2 * * *', 'zh-CN')).toBe('每 2 小时');
    expect(describeCron('0 30 8 * * *', 'en')).toBe('Daily at 08:30');
    expect(describeCron('0 0 9 * * 0', 'zh-CN')).toBe('每周日 09:00');
    expect(describeCron('0 0 1 1 * *', 'zh-CN')).toBeUndefined();
  });

  it('evaluates against status data and keeps unknown shapes raw', () => {
    expect(isDeclarativeValueExpr({ $cron: 'pollCron' })).toBe(true);
    expect(evaluateDeclarativeValue({ $cron: 'pollCron' }, { pollCron: '0 */5 * * * *' }, 'zh-CN')).toBe('每 5 分钟');
    expect(evaluateDeclarativeValue({ $cron: 'pollCron' }, { pollCron: '@hourly' }, 'en')).toBe('@hourly');
    expect(evaluateDeclarativeValue({ $cron: 'pollCron' }, {}, 'en')).toBeUndefined();
  });
});
