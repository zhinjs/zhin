import { describe, expect, it } from 'vitest';
import {
  defineSchedule,
  parseScheduleDefinition,
  type ScheduleContext,
} from '../../../src/feature/schedule/index.js';

describe('defineSchedule shorthand', () => {
  it('accepts defineSchedule(cron, executeFn)', async () => {
    let ran = false;
    const def = defineSchedule('*/5 * * * *', async () => {
      ran = true;
    });
    expect(def.cron).toBe('*/5 * * * *');
    expect(def.description).toBeUndefined();
    expect(Object.isFrozen(def)).toBe(true);
    expect(parseScheduleDefinition(def)).toEqual(def);

    await def.execute({} as ScheduleContext);
    expect(ran).toBe(true);
  });

  it('accepts defineSchedule(cron, executeFn, options)', () => {
    const def = defineSchedule(
      '0 9 * * *',
      () => {},
      {
        title: '早报',
        titleI18n: { en: 'Morning briefing' },
        description: 'Daily briefing',
        kind: 'user-task',
      },
    );
    expect(def.cron).toBe('0 9 * * *');
    expect(def.title).toBe('早报');
    expect(def.titleI18n).toEqual({ en: 'Morning briefing' });
    expect(Object.isFrozen(def.titleI18n)).toBe(true);
    expect(def.description).toBe('Daily briefing');
    expect(def.kind).toBe('user-task');
  });

  it('rejects invalid shorthand arguments', () => {
    expect(() => defineSchedule('   ', () => {})).toThrow(
      'Schedule definition requires a non-empty cron string',
    );
    expect(() => defineSchedule('* * * * *', 'nope' as never)).toThrow(
      'Schedule definition requires execute()',
    );
    expect(() => defineSchedule('* * * * *', () => {}, [] as never)).toThrow(
      'Schedule options must be an object',
    );
    expect(() =>
      defineSchedule('* * * * *', () => {}, { cron: '0 * * * *' } as never),
    ).toThrow('Schedule shorthand options must not declare cron or execute');
    expect(() =>
      defineSchedule('* * * * *', () => {}, { execute: () => {} } as never),
    ).toThrow('Schedule shorthand options must not declare cron or execute');
    expect(() =>
      defineSchedule('* * * * *', () => {}, { kind: 'invalid' as never }),
    ).toThrow("Schedule definition kind must be 'plugin-internal' or 'user-task'");
  });

  it('keeps existing object overload and withConfig unchanged', () => {
    const objDef = defineSchedule({
      cron: '0 0 * * *',
      description: 'midnight',
      execute() {},
    });
    expect(objDef.cron).toBe('0 0 * * *');
    expect(objDef.description).toBe('midnight');

    const withCfg = defineSchedule.withConfig<{ readonly tz: string }>()({
      cron: '0 8 * * *',
      execute(ctx) {
        void ctx.config.tz;
      },
    });
    expect(withCfg.cron).toBe('0 8 * * *');
  });
});
