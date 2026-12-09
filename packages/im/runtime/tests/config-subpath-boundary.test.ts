import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('@zhin.js/runtime/config subpath boundary', () => {
  it('loads without pulling HMR, RootRuntime, es-module-lexer, or ajv eagerly', () => {
    const entry = resolve(import.meta.dirname, '../lib/config-entry.js');
    const script = `
      import { registerHooks } from 'node:module';
      const loaded = [];
      registerHooks({
        resolve(specifier, context, next) {
          const res = next(specifier, context);
          if (res.url) loaded.push(res.url);
          return res;
        },
      });
      await import(${JSON.stringify(entry)});
      const forbidden = loaded.filter((u) =>
        u.includes('root-runtime.js')
        || u.includes('hmr-coordinator.js')
        || u.includes('es-module-lexer')
        || u.includes('/ajv/')
      );
      process.stdout.write(JSON.stringify(forbidden));
    `;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual([]);
  });
});
