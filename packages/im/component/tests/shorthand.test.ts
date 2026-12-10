import { describe, expect, it } from 'vitest';
import { createToken } from '@zhin.js/plugin-runtime';
import {
  defineComponent,
  parseComponentDefinition,
  type ComponentContext,
} from '../src/index.js';

describe('defineComponent shorthand', () => {
  it('accepts defineComponent(renderFn) with inferred props and result', () => {
    const def = defineComponent((props: { readonly name: string }) => `Hello ${props.name}`);
    expect(def.$feature).toBe('zhin.component/1');
    expect(Object.isFrozen(def)).toBe(true);
    expect(parseComponentDefinition(def)).toBe(def);
    expect(def.render({ name: 'Zhin' }, {} as ComponentContext)).toBe('Hello Zhin');
  });

  it('accepts defineComponent(renderFn, options) with previewProps and previewServices', () => {
    const greetingToken = createToken<string>('test.greeting');
    const def = defineComponent(
      (props: { readonly name: string }, ctx) => `${ctx.use(greetingToken)} ${props.name}`,
      {
        previewProps: { name: 'World' },
        previewServices: [{ token: greetingToken, value: 'Hi' }],
      },
    );
    expect(def.previewProps).toEqual({ name: 'World' });
    expect(def.previewServices).toHaveLength(1);
    expect(parseComponentDefinition(def)).toBe(def);
  });

  it('rejects invalid shorthand arguments', () => {
    expect(() => defineComponent(() => 'ok', [] as never)).toThrow('Component options must be an object');
    expect(() =>
      defineComponent(() => 'ok', { render: () => 'dup' } as never),
    ).toThrow('Component shorthand options must not declare render');
    expect(() => defineComponent(null as never)).toThrow(
      'Component definition must be an object or (render, options?)',
    );
  });

  it('keeps existing object overload and withConfig unchanged', () => {
    const objDef = defineComponent<{ readonly label: string }, string>({
      previewProps: { label: 'btn' },
      render: ({ label }) => `[${label}]`,
    });
    expect(objDef.render({ label: 'go' }, {} as ComponentContext)).toBe('[go]');

    const withCfg = defineComponent.withConfig<{ readonly prefix: string }>()({
      render: (_props: Record<string, never>, ctx) => `${ctx.config.prefix}!`,
    });
    expect(withCfg.$feature).toBe('zhin.component/1');
  });
});
