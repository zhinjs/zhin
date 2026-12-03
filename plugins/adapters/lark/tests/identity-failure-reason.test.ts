/** #1250 b111: a refused Lark identity lookup says why, without credentials. */
import { describe, expect, it } from 'vitest';
import { larkFailureReason } from '../src/adapter.js';
import { larkHttpFailureReason, MAX_FAILURE_BODY_BYTES } from '../src/failure-reason.js';

describe('Lark identity verification failure reason', () => {
  it('carries code and msg and masks the account secrets', () => {
    expect(larkFailureReason({ code: 10014, msg: 'app secret invalid: app-secret-value' }, ['app-secret-value', undefined]))
      .toBe('app secret invalid: *** (code 10014)');
    expect(larkFailureReason({ code: 99991663 }, [])).toBe('unknown (code 99991663)');
  });
});

describe('Lark failure reason masking order (#1250 b111)', () => {
  it('masks before it cuts, so a secret across the boundary is not half kept', () => {
    const secret = 'boundary-secret-0123456789';
    const reason = larkFailureReason({ code: 1, msg: `${'x'.repeat(290)} ${secret}` }, [secret]);
    expect(reason).not.toMatch(/boundary|0123456789/u);
  });
});

// cubic #1447: the code is bounded like the message; an oversized error body is never buffered.
describe('Lark failure reason bounds (cubic #1447)', () => {
  it('keeps only a numeric code', async () => {
    expect(larkFailureReason({ code: 'Bearer abcdefghijklmnopqrstuvwxyz'.repeat(100), msg: 'x' }, [])).toBe('x (code unknown)');
    expect(larkFailureReason({ code: { a: 1 }, msg: 'x' }, [])).toBe('x (code unknown)');
    expect(larkFailureReason({ code: 1.5, msg: 'x' }, [])).toBe('x (code unknown)');
  });

  it('reads at most the bounded body and cancels a longer one', async () => {
    const small = new Response(JSON.stringify({ code: 7, msg: 'no permission' }), { status: 403 });
    expect(await larkHttpFailureReason(small, [])).toBe('no permission (code 7)');
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(16 * 1024).fill(32)); },
      cancel() { cancelled = true; },
    });
    expect(await larkHttpFailureReason(new Response(endless, { status: 500 }), [])).toBeUndefined();
    expect(cancelled).toBe(true);
    // Only the chunk that crosses the limit is read past it.
    expect(pulled * 16 * 1024).toBeLessThanOrEqual(MAX_FAILURE_BODY_BYTES + 16 * 1024);
    const declared = new Response('{}', { status: 500, headers: { 'content-length': String(MAX_FAILURE_BODY_BYTES + 1) } });
    expect(await larkHttpFailureReason(declared, [])).toBeUndefined();
  });
});
