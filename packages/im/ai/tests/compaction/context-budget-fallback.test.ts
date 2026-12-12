import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('ai', () => {
  throw new Error('Cannot find package \'ai\'');
});

import { estimateContextFixedTokens } from '../../src/compaction/context-budget.js';

describe('estimateContextFixedTokens zero-dependency fallback', () => {
  it('falls back to zodLikeToJsonSchema when Vercel AI SDK is not installed', async () => {
    const tokens = await estimateContextFixedTokens({
      systemPrompt: 'You are a helpful assistant.',
      tools: [
        {
          name: 'weather',
          description: 'Query city weather',
          parameters: z.object({
            city: z.string().describe('City name'),
            days: z.number().int().optional(),
          }),
        },
      ],
    });
    expect(tokens).toBeGreaterThan(0);

    const legacyTokens = await estimateContextFixedTokens({
      systemPrompt: '',
      tools: [
        {
          name: 'legacy_tool',
          description: 'Uses toJsonSchema',
          parameters: {
            toJsonSchema: () => ({ type: 'object', properties: { flag: { type: 'boolean' } } }),
          } as unknown as z.ZodTypeAny,
        },
      ],
    });
    expect(legacyTokens).toBeGreaterThan(0);
  });
});
