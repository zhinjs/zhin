import { featureId } from '@zhin.js/plugin-runtime';
import { capture, captured, defineFeatureProvider, directoryModules } from '@zhin.js/feature-kit';
import { ComponentIndex } from './component-index.js';
import { defineComponent, parseComponentDefinition } from './definition.js';

export const componentFeatureId = featureId('zhin.component');

const componentFeature = defineFeatureProvider({
  protocol: 1,
  id: componentFeatureId,
  authoring: {
    setupMethod: 'addComponent',
    normalizeSetupArgs: (...args: unknown[]) => {
      if (typeof args[0] === 'function') {
        return defineComponent(args[0] as never, args[1] as never);
      }
      return args[0];
    },
    conventions: [directoryModules({
      id: 'components-index',
      extensions: ['ts', 'tsx', 'js', 'mjs', 'cjs'],
      layouts: [{ segments: ['components', capture('name')], localName: (values) => captured(values, 'name') }],
    })],
    validate: parseComponentDefinition,
  },
  runtime: {
    project(slots, context) {
      return { value: new ComponentIndex(slots, context.snapshot) };
    },
  },
});

export { componentFeature };
export default componentFeature;
