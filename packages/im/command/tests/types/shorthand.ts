/** Type inference checks for defineCommand shorthand overloads and CommandContext shortcuts. */
import { expectTypeOf } from 'vitest';
import { defineCommand } from '../../src/index.js';

// 1. defineCommand(fn)
const fnOnly = defineCommand(async ({ prompt, confirm, choose, reply }) => {
  const name = await prompt('新昵称是什么？', { timeout: 30, placeholder: '2-12 个字' });
  expectTypeOf(name).toEqualTypeOf<string | undefined>();

  const ok = await confirm('确定吗？', { timeout: 15 });
  expectTypeOf(ok).toEqualTypeOf<boolean | undefined>();

  const env = await choose('选择环境', ['staging', { label: '生产', value: 'prod' }] as const);
  expectTypeOf(env).toEqualTypeOf<'staging' | 'prod' | undefined>();

  await reply('处理中...');
  return name ? `以后叫你 ${name}` : '超时了';
});
expectTypeOf(fnOnly.execute).returns.toEqualTypeOf<string | Promise<string>>();

// 2. defineCommand(pattern, fn)
const patternOnly = defineCommand('改昵称', async ({ prompt }) => {
  const name = await prompt('新昵称？');
  return name ?? '未修改';
});
expectTypeOf(patternOnly.execute).returns.toEqualTypeOf<string | Promise<string>>();

// 3. defineCommand(pattern, fn, options)
const withOptions = defineCommand(
  '改昵称',
  ({ params, options }) => {
    expectTypeOf(params.count).toEqualTypeOf<number>();
    expectTypeOf(options.quiet).toEqualTypeOf<boolean | undefined>();
    return `${params.count}`;
  },
  {
    description: '修改昵称',
    params: { count: { type: 'integer' } },
    options: { quiet: { type: 'boolean' } },
  },
);
expectTypeOf(withOptions.execute).returns.toEqualTypeOf<`${number}` | Promise<`${number}`>>();
