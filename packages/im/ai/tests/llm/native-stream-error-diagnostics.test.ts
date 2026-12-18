import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { getLogger } from '@zhin.js/logger';
import { anthropicProvider } from '../../src/providers/api-key.js';
import { driverFixture, callContext, prompt } from '../providers/fixtures.js';

describe('native_llm_stream_error safe 4xx diagnostics', () => {
  it('logs whitelisted error_field and error_reason on 400 without leaking secret body text', async () => {
    const secret = 'synthetic-private-400-payload-xyz';
    const warn = vi.spyOn(getLogger('LLM'), 'warn').mockImplementation(() => {});
    const fixture = driverFixture({
      definition: anthropicProvider,
      options: { baseUrl: 'https://api.anthropic.com/v1' },
      model: { id: 'claude-sonnet-5-5', protocol: 'anthropic-messages', kinds: ['language'], streaming: true },
      parameters: { maxRetries: 0 },
      fetch: async () => Response.json(
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: `messages.5.content.0.thinking.signature: Invalid signature in thinking block (${secret})`,
          },
        },
        { status: 400 },
      ),
    });
    const client = await fixture.runtime.openOperation({ context: callContext });
    try {
      await (async () => {
        const run = await client.stream({ request: { context: prompt } });
        for await (const event of run) void event;
      })().catch(() => undefined);

      const logged = warn.mock.calls.flat().map(String).join('\n');
      expect(logged).toContain('native_llm_stream_error');
      expect(logged).toContain('status: 400');
      expect(logged).toContain('error_type: invalid_request_error');
      expect(logged).toContain('error_field: messages.5.content.0.thinking.signature');
      expect(logged).toContain('error_reason: invalid_thinking_signature');
      expect(inspect(warn.mock.calls)).not.toContain(secret);
    } finally {
      await client.close();
      warn.mockRestore();
    }
  });
});
