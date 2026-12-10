import { featureId } from '@zhin.js/plugin-runtime';
import { capture, captured, defineFeatureProvider, directoryModules } from '@zhin.js/feature-kit';
import { defineSchedule, parseScheduleDefinition } from './definition.js';
import { ScheduleIndex } from './schedule-index.js';

export const scheduleFeatureId = featureId('zhin.schedule');

const scheduleFeature = defineFeatureProvider({
  protocol: 1,
  id: scheduleFeatureId,
  authoring: {
    setupMethod: 'addSchedule',
    normalizeSetupArgs: (...args: unknown[]) => {
      if (typeof args[0] === 'string') {
        return defineSchedule(args[0], args[1] as never, args[2] as never);
      }
      return args[0];
    },
    conventions: [directoryModules({
      id: 'schedules-index',
      layouts: [{ segments: ['schedules', capture('name')], localName: (values) => captured(values, 'name') }],
    })],
    validate: value => parseScheduleDefinition(value),
  },
  runtime: {
    project(slots, context) {
      const index = new ScheduleIndex(slots, context.snapshot);
      return {
        value: index,
        dispose: () => index.stop(),
        handoff: {
          activateNext: () => index.start(),
          deactivateNext: () => index.stop(),
        },
      };
    },
  },
});

export default scheduleFeature;
