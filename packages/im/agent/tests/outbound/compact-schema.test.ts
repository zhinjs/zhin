import Ajv from 'ajv';
import { describe, expect, it, vi } from 'vitest';
import { aiOutboundJsonSchema, type AiOutboundSegmentProfile } from '@zhin.js/core';
import { resolveTurnCapabilities, type AdapterCapabilityProfile } from '@zhin.js/adapter';
import type { AgentMessage, StreamOptions } from '@zhin.js/ai';
import {
  compactOutboundJsonSchema,
  decodeStructuredReply,
  pruneReplySegmentsProfile,
  structuredReplyInstruction,
  structuredReplySchema,
} from '../../src/outbound/structured-reply.js';
import { recoverStructuredReply } from '../../src/core/structured-reply-recovery.js';
import { estimatePromptTokens } from '../../src/prompt/estimate-tokens.js';
import { executionBundle } from '../helpers/execution-bundle.js';
import { assistantTextReply, wireMockLlmApi } from '../helpers/mock-llm-api.js';
import { collectAgentLoopTurnRun, runAgentLoopTextTurnRun } from '../../src/core/agent-core-run.js';

const icqqLikeProfile: AdapterCapabilityProfile = {
  default: {
    messaging: {
      segments: {
        supported: ['text', 'mention', 'image', 'audio', 'video', 'file', 'share'],
        interactive: 'text',
      },
    },
  },
};

const interactiveProfile: AdapterCapabilityProfile = {
  default: {
    messaging: {
      segments: {
        supported: ['text', 'mention', 'image', 'markdown', 'keyboard'],
        interactive: 'native',
      },
    },
  },
};

describe('compact outbound schema and platform-aware pruning', () => {
  it('strips redundant schema descriptions while keeping property names like share.data.description', () => {
    const shareProfile: AiOutboundSegmentProfile = {
      types: ['text', 'share'],
      extensions: { share: { fields: ['description'] } },
    };
    const rawSchema = structuredReplySchema(shareProfile);
    const compact = compactOutboundJsonSchema(rawSchema);

    expect(JSON.stringify(compact)).not.toContain('"分享摘要"');
    expect(JSON.stringify(compact)).not.toContain('"文本内容"');
    const branches = (((compact.properties as any).messages.items.properties).segments.items.anyOf as any[]);
    const shareBranch = branches.find(branch => branch.properties.type.const === 'share');
    expect(shareBranch.properties.data.properties.description).toEqual({ type: 'string' });
    expect(shareBranch.properties.data.required).toEqual(['url', 'title', 'description']);
  });

  it('prunes keyboard segments when platformCapabilities declares interactive: text', () => {
    const caps = resolveTurnCapabilities({
      profile: icqqLikeProfile,
      conversation: { endpoint: { id: 'bot', adapter: 'icqq' }, kind: 'group', id: 'g1' },
    });
    const pruned = pruneReplySegmentsProfile(undefined, caps);
    expect(pruned.types).not.toContain('keyboard');
    expect(pruned.types).toContain('text');

    const schema = structuredReplySchema(pruned, { compact: true });
    const branches = (((schema.properties as any).messages.items.properties).segments.items.anyOf as any[]);
    expect(branches.some(branch => branch.properties?.type?.const === 'keyboard')).toBe(false);

    const nativeCaps = resolveTurnCapabilities({
      profile: interactiveProfile,
      conversation: { endpoint: { id: 'bot', adapter: 'telegram' }, kind: 'private', id: 'u1' },
    });
    expect(pruneReplySegmentsProfile(undefined, nativeCaps).types).toContain('keyboard');
  });

  it('validates outbound payloads identically with Ajv and decodeStructuredReply while saving schema + instruction tokens', () => {
    const caps = resolveTurnCapabilities({
      profile: icqqLikeProfile,
      conversation: { endpoint: { id: 'bot', adapter: 'icqq' }, kind: 'group', id: 'g1' },
    });
    const prunedProfile = pruneReplySegmentsProfile(undefined, caps);
    const compactSchema = structuredReplySchema(prunedProfile, { compact: true });

    const validateRaw = new Ajv().compile(aiOutboundJsonSchema);
    const validateCompact = new Ajv().compile(compactSchema);

    const validPayloads = [
      { messages: [] },
      { messages: [{ segments: [{ type: 'text', data: { text: '你好' } }, { type: 'mention', data: { target: '12345' } }] }] },
      { messages: [{ segments: [{ type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } }] }] },
    ];
    for (const payload of validPayloads) {
      expect(validateRaw(payload)).toBe(true);
      expect(validateCompact(payload)).toBe(true);
      expect(decodeStructuredReply(JSON.stringify(payload), prunedProfile)).toHaveLength(payload.messages.length);
    }

    const invalidPayload = { messages: [{ segments: [{ type: 'text', data: {} }] }] };
    expect(validateRaw(invalidPayload)).toBe(false);
    expect(validateCompact(invalidPayload)).toBe(false);

    const rawSchemaTokens = estimatePromptTokens(JSON.stringify(aiOutboundJsonSchema));
    const compactSchemaTokens = estimatePromptTokens(JSON.stringify(compactSchema));
    const instructionTokens = estimatePromptTokens(structuredReplyInstruction(prunedProfile));
    expect(rawSchemaTokens - compactSchemaTokens).toBeGreaterThanOrEqual(220);
    expect(instructionTokens).toBeLessThanOrEqual(220);
  });

  it('wires compacted outputSchema and platform-pruned instruction into live IM turns with platformCapabilities', async () => {
    const runWithCaps = async (platformCaps: ReturnType<typeof resolveTurnCapabilities>) => {
      const llm = wireMockLlmApi({
        models: ['m'],
        responder: () => assistantTextReply(JSON.stringify({ messages: [{ segments: [{ type: 'text', data: { text: 'ok' } }] }] })),
      });
      const streamOptions: (StreamOptions | undefined)[] = [];
      const original = llm.runtime.stream.bind(llm.runtime);
      vi.spyOn(llm.runtime, 'stream').mockImplementation((model, context, opts) => {
        streamOptions.push(opts);
        return original(model, context, opts);
      });
      const host = {
        contextRepository: { loadContext: async () => ({ messages: [] as AgentMessage[] }), appendMessages: async () => undefined },
        getTurnExecution: () => executionBundle({
          model: { api: 'fixture', provider: llm.provider.name, input: ['text'], contextWindow: 0, maxTokens: 8192, ...llm.runtime.model(llm.provider.name, llm.provider.models?.[0]) },
          completion: llm.runtime,
        }),
        completion: llm.runtime,
        config: { maxIterations: 2, toolExecution: 'sequential', compaction: {}, contextTokens: 100_000, toolBudget: { autoContinue: 'off', progressMaxUpdates: 0, extendBy: 0 } },
        compactionRuntime: { transformContext: async (messages: AgentMessage[]) => messages },
        getActiveTurnTracker: () => undefined,
        promptTraceConfig: {},
        phaseConfig: {},
      };
      await collectAgentLoopTurnRun(runAgentLoopTextTurnRun({
        host: host as never,
        sessionId: 's-compact',
        rawContent: 'hello',
        promptProfile: { kind: 'interactive' },
        turnContext: {
          input: { text: 'hello', platformCapabilities: platformCaps },
          origin: { kind: 'im', platform: 'icqq', endpoint: 'bot', scope: 'group', sceneId: 'g1' },
          principal: { subjectId: '123', roles: ['user'] },
          session: { key: 's-compact' },
        },
        allTools: [],
        resolvedTools: [],
        toolExecution: { execute: async () => ({ status: 'completed', output: 'ok', durationMs: 1 }) } as never,
        personaEnhanced: '',
        modelId: 'm',
        modelCandidates: ['m'],
        toolLoading: 'direct',
        conversationPersistence: 'session',
      }));
      return { opts: streamOptions[0], sys: llm.calls[0]?.context.systemPrompt ?? '' };
    };

    const icqqCaps = resolveTurnCapabilities({ profile: icqqLikeProfile, conversation: { endpoint: { id: 'bot', adapter: 'icqq' }, kind: 'group', id: 'g1' } });
    const icqq = await runWithCaps(icqqCaps);
    const icqqAnyOf = (icqq.opts?.outputSchema as any).properties.messages.items.properties.segments.items.anyOf as any[];
    expect(icqqAnyOf.some(branch => branch.properties?.type?.const === 'keyboard')).toBe(false);
    expect(JSON.stringify(icqq.opts?.outputSchema)).not.toContain('"文本内容"');
    expect(icqq.sys).not.toContain('keyboard:');

    const tgCaps = resolveTurnCapabilities({ profile: interactiveProfile, conversation: { endpoint: { id: 'bot', adapter: 'telegram' }, kind: 'private', id: 'u1' } });
    const tg = await runWithCaps(tgCaps);
    const tgAnyOf = (tg.opts?.outputSchema as any).properties.messages.items.properties.segments.items.anyOf as any[];
    expect(tgAnyOf.some(branch => branch.properties?.type?.const === 'keyboard')).toBe(true);
    expect(JSON.stringify(tg.opts?.outputSchema)).not.toContain('"文本内容"');
    expect(tg.sys).toContain('keyboard:');
  });

  it('guards pruneKeyboardFromSchema against empty anyOf and aligns recoverStructuredReply with platformCapabilities', async () => {
    const keyboardOnlySchema: Record<string, unknown> = {
      type: 'object',
      properties: {
        messages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              segments: {
                type: 'array',
                items: {
                  anyOf: [{ type: 'object', properties: { type: { const: 'keyboard' }, data: { type: 'object' } } }],
                },
              },
            },
          },
        },
      },
    };
    const pruned = compactOutboundJsonSchema(keyboardOnlySchema, { interactiveSupported: false });
    const prunedAnyOf = (pruned as any).properties.messages.items.properties.segments.items.anyOf as any[];
    expect(prunedAnyOf.length).toBeGreaterThan(0);
    expect(prunedAnyOf[0].properties.type.const).toBe('text');

    // Cache saturation above 64 profiles does not fail or grow without bound
    for (let i = 0; i < 70; i += 1) {
      structuredReplySchema({ types: ['text'], reaction: { values: [{ value: `r${i}`, label: `R${i}` }] } }, { compact: true });
    }

    const icqqCaps = resolveTurnCapabilities({ profile: icqqLikeProfile, conversation: { endpoint: { id: 'bot', adapter: 'icqq' }, kind: 'group', id: 'g1' } });
    const seen: { systemPrompt?: string; outputSchema?: Record<string, unknown> } = {};
    const transport = {
      completeSimple: vi.fn(),
      complete: vi.fn(async (_m: unknown, ctx: { systemPrompt?: string }, opts?: { outputSchema?: Record<string, unknown> }) => {
        seen.systemPrompt = ctx.systemPrompt;
        seen.outputSchema = opts?.outputSchema;
        return {
          role: 'assistant' as const,
          content: [{ type: 'text' as const, text: JSON.stringify({ messages: [{ segments: [{ type: 'text', data: { text: 'fixed' } }] }] }) }],
          stopReason: 'stop' as const,
          api: 'test',
          provider: 'test',
          model: 'm',
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          timestamp: 1,
        };
      }),
    };
    const recovered = await recoverStructuredReply({
      transport: transport as never,
      model: { id: 'm', sdk: 'openai' } as never,
      raw: 'bad output',
      error: new Error('invalid json'),
      platformCapabilities: icqqCaps,
    });
    expect(recovered.assistant).toBeDefined();
    expect(seen.systemPrompt).not.toContain('keyboard:');
    const recoveryAnyOf = (seen.outputSchema as any).properties.messages.items.properties.segments.items.anyOf as any[];
    expect(recoveryAnyOf.some(branch => branch.properties?.type?.const === 'keyboard')).toBe(false);
    expect(JSON.stringify(seen.outputSchema)).not.toContain('"文本内容"');
  });
});
