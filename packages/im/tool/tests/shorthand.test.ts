import { describe, expect, it } from 'vitest';
import {
  defineAgentTool,
  parseAgentToolDefinition,
  type ExecutableToolInputSchema,
  type ToolExecutionContext,
  type ZhinToolInputSchema,
} from '../src/index.js';

declare module '@zhin.js/feature-kit' {
  interface AdapterRegistry {
    'tool-shorthand-adapter': { readonly ping: () => string };
  }
}

describe('defineAgentTool shorthands', () => {
  it('accepts defineAgentTool(description, executeFn, options?)', async () => {
    const def = defineAgentTool(
      'Return current status',
      (_input, ctx) => {
        void ctx.$client.ping;
        return 'ok';
      },
      {
        adapter: 'tool-shorthand-adapter',
        readOnly: true,
        requiresApproval: 'never',
        tags: ['status'],
      },
    );
    expect(def.$feature).toBe('zhin.agent-tool/1');
    expect(def.description).toBe('Return current status');
    expect(def.readOnly).toBe(true);
    expect(def.requiresApproval).toBe('never');
    expect(def.adapter).toBe('tool-shorthand-adapter');
    expect(def.platforms).toEqual(['tool-shorthand-adapter']);
    expect(def.tags).toEqual(['status']);
    expect(Object.isFrozen(def)).toBe(true);
    expect(parseAgentToolDefinition(def)).toBe(def);

    const result = await def.execute(
      undefined,
      { $client: { ping: () => 'pong' } } as unknown as ToolExecutionContext<unknown, string | undefined>,
    );
    expect(result).toBe('ok');
  });

  it('accepts defineAgentTool(description, executeFn) with default options', () => {
    const def = defineAgentTool('Simple echo', () => 'echo');
    expect(def.description).toBe('Simple echo');
    expect(def.requiresApproval).toBe('on-risk');
    expect(def.inputSchema).toBeUndefined();
  });

  it('accepts defineAgentTool(description, jsonSchema, executeFn, options?)', () => {
    const schema = {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    } as const;
    const def = defineAgentTool(
      'Query weather',
      schema,
      (input) => input,
      { readOnly: true },
    );
    expect(def.description).toBe('Query weather');
    expect(def.inputSchema).toBe(schema);
    expect(def.readOnly).toBe(true);
    expect(parseAgentToolDefinition(def)).toBe(def);
  });

  it('accepts defineAgentTool(description, executableSchema, executeFn) with input inference (object & callable schemas)', async () => {
    // Zod-style object executable schema
    const zodLike: ExecutableToolInputSchema<{ readonly city: string }> = {
      safeParse(input: unknown) {
        return { success: true, data: input as { readonly city: string } };
      },
      toJSONSchema() {
        return { type: 'object', properties: { city: { type: 'string' } } };
      },
    };
    const zodTool = defineAgentTool('Zod weather', zodLike, (input) => input.city.toUpperCase());
    expect(zodTool.inputSchema).toBe(zodLike);
    expect(await zodTool.execute({ city: 'tokyo' }, {} as ToolExecutionContext<unknown, string | undefined>)).toBe('TOKYO');

    // @zhin.js/schema-style callable function executable schema
    const callableSchema = Object.assign(
      (value: unknown) => value,
      {
        safeParse(input: unknown) {
          return { success: true as const, data: input };
        },
        toJsonSchema() {
          return { type: 'object', properties: { count: { type: 'number' } } };
        },
      },
    ) as unknown as ZhinToolInputSchema<{ readonly count: number }>;

    const zhinSchemaTool = defineAgentTool(
      'Schema counter',
      callableSchema,
      (input) => input.count + 1,
      { requiresApproval: 'never' },
    );
    expect(zhinSchemaTool.inputSchema).toBe(callableSchema);
    expect(zhinSchemaTool.requiresApproval).toBe('never');
    expect(
      await zhinSchemaTool.execute({ count: 41 }, {} as ToolExecutionContext<unknown, string | undefined>),
    ).toBe(42);
  });

  it('rejects invalid shorthand arguments', () => {
    expect(() => defineAgentTool('   ', () => 'x')).toThrow('Agent Tool description cannot be empty');
    expect(() => defineAgentTool('Desc', 'nope' as never)).toThrow('Agent Tool execute must be a function');
    expect(() =>
      defineAgentTool('Desc', { type: 'object', properties: {} }, 'nope' as never),
    ).toThrow('Agent Tool execute must be a function');
    expect(() => defineAgentTool('Desc', () => 'x', [] as never)).toThrow('Agent Tool options must be an object');
    expect(() =>
      defineAgentTool('Desc', () => 'x', { description: 'dup' } as never),
    ).toThrow('Agent Tool shorthand options must not declare description or execute');
    expect(() =>
      defineAgentTool('Desc', { type: 'object', properties: {} }, () => 'x', { inputSchema: {} } as never),
    ).toThrow('Agent Tool shorthand options must not declare description, inputSchema, or execute');
    expect(() =>
      defineAgentTool('Desc', () => 'x', { readOnly: true }, 'extra' as never),
    ).toThrow('Agent Tool shorthand (description, execute, options?) accepts at most 3 arguments');
    expect(() => defineAgentTool(null as never)).toThrow(
      'Agent Tool definition must be an object or (description, [inputSchema,] execute, options?)',
    );
  });

  it('keeps existing object overload and withConfig unchanged', () => {
    const objDef = defineAgentTool({
      description: 'Legacy tool',
      readOnly: true,
      execute: () => 123,
    });
    expect(objDef.description).toBe('Legacy tool');
    expect(objDef.readOnly).toBe(true);

    const withCfg = defineAgentTool.withConfig<{ readonly apiKey: string }>()({
      description: 'Configured tool',
      execute(_input, ctx) {
        return ctx.config.apiKey;
      },
    });
    expect(withCfg.description).toBe('Configured tool');
  });
});
