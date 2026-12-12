import { featureId } from '@zhin.js/plugin-runtime';
import { capture, captured, defineFeatureProvider, directoryModules } from '@zhin.js/feature-kit';
import { defineHandler, parseHandlerDefinition } from './definition.js';
import { HandlerIndex } from './handler-index.js';

export const handlerFeatureId = featureId('zhin.handler');

const handlerFeature = defineFeatureProvider({
  protocol: 1,
  id: handlerFeatureId,
  authoring: {
    setupMethod: 'addHandler',
    normalizeSetupArgs: (...args: unknown[]) => {
      if (typeof args[0] === 'function' || typeof args[0] === 'string') {
        return defineHandler(args[0] as never, args[1] as never, args[2] as never);
      }
      return args[0];
    },
    conventions: [directoryModules({
      id: 'handlers-index',
      layouts: [{ segments: ['handlers', capture('name')], localName: (values) => captured(values, 'name') }],
    })],
    validate: parseHandlerDefinition,
  },
  runtime: {
    project(slots, context) {
      return { value: new HandlerIndex(slots, context.snapshot) };
    },
  },
});

export { handlerFeature };
export default handlerFeature;
