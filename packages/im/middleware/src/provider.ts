import { featureId } from '@zhin.js/plugin-runtime';
import { capture, captured, defineFeatureProvider, directoryModules } from '@zhin.js/feature-kit';
import { defineMiddleware, parseMiddlewareDefinition } from './definition.js';
import { MiddlewareIndex } from './middleware-index.js';

/** @internal Runtime Feature identity. */
export const middlewareFeatureId = featureId('zhin.middleware');

/** @internal Runtime Feature provider. */
const middlewareFeature = defineFeatureProvider({
  protocol: 1,
  id: middlewareFeatureId,
  authoring: {
    setupMethod: 'addMiddleware',
    normalizeSetupArgs: (...args: unknown[]) => {
      if (typeof args[0] === 'function') {
        if (args[1] !== undefined) {
          if (!args[1] || typeof args[1] !== 'object' || Array.isArray(args[1])) {
            throw new TypeError('Middleware options must be an object');
          }
          return defineMiddleware({ ...(args[1] as Record<string, unknown>), handle: args[0] } as never);
        }
        return defineMiddleware(args[0] as never);
      }
      if (typeof args[0] === 'string') {
        return defineMiddleware(args[0] as never, args[1] as never, args[2] as never);
      }
      return args[0];
    },
    conventions: [directoryModules({
      id: 'middlewares-index',
      extensions: ['ts', 'tsx', 'js', 'mjs', 'cjs'],
      layouts: [{ segments: ['middlewares', capture('name')], localName: (values) => captured(values, 'name') }],
    })],
    validate: parseMiddlewareDefinition,
  },
  runtime: {
    project(slots, context) {
      return { value: new MiddlewareIndex(slots, context.snapshot) };
    },
  },
});

export { middlewareFeature };
export default middlewareFeature;
