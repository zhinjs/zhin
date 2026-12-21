/**
 * The browser bundle replaces `@zhin.js/console-contract` with `CONSOLE_CONTRACT_STUB`; the stub's
 * value expressions must read data the same way the real package does.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as contract from '@zhin.js/console-contract';

async function loadStub(): Promise<Record<string, (...args: unknown[]) => unknown>> {
  const source = readFileSync(fileURLToPath(new URL('../../src/client-build/typescript-builder.ts', import.meta.url)), 'utf8');
  const literal = /const CONSOLE_CONTRACT_STUB = (\[[\s\S]*?\n\])\.join/u.exec(source)?.[1];
  if (!literal) throw new Error('CONSOLE_CONTRACT_STUB not found');
  const lines = new Function(`return ${literal};`)() as string[];
  return import(`data:text/javascript;base64,${Buffer.from(lines.join('\n')).toString('base64')}`);
}

describe('console-contract browser stub', () => {
  it('reads cron expressions like the real package', async () => {
    const stub = await loadStub();
    const crons = ['0 */5 * * * *', '*/10 * * * *', '0 0 */2 * * *', '0 30 */2 * * *', '0 15 * * * *', '0 30 8 * * *', '0 0 9 * * 1', '*/15 * * * * *', '0 0 1 1 * *', 'x'];
    for (const locale of ['zh-CN', 'en'] as const) {
      for (const cron of crons) {
        expect(stub.describeCron(cron, locale), `${locale} ${cron}`).toBe(contract.describeCron(cron, locale));
        expect(stub.evaluateDeclarativeValue({ $cron: 'c' }, { c: cron }, locale)).toBe(contract.evaluateDeclarativeValue({ $cron: 'c' }, { c: cron }, locale));
      }
    }
    expect(stub.isDeclarativeValueExpr({ $cron: 'c' })).toBe(true);
  });
});
