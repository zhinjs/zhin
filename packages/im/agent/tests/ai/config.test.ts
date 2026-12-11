import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  isPhaseTraceEnabled,
  isPromptTraceEnabled,
  isPromptCacheEnabled,
  buildAgentPromptCacheStreamOptions,
  validateModelRuntimeConfig,
} from '../../src/config/index.js';
import { resolveAiConfig } from '../../src/plugin-runtime/host/config.js';

describe('isPhaseTraceEnabled', () => {
  it('config.phaseTrace=true 时应直接开启', () => {
    expect(isPhaseTraceEnabled({ ...DEFAULT_CONFIG, phaseTrace: true }, {} as NodeJS.ProcessEnv)).toBe(true);
  });

  it('config.phaseTrace=false 但环境变量开启时应开启', () => {
    expect(isPhaseTraceEnabled(
      { ...DEFAULT_CONFIG, phaseTrace: false },
      { ZHIN_AGENT_PHASE_TRACE: '1' } as NodeJS.ProcessEnv,
    )).toBe(true);
  });

  it('配置与环境变量都未开启时应关闭', () => {
    expect(isPhaseTraceEnabled(
      { ...DEFAULT_CONFIG, phaseTrace: false },
      {} as NodeJS.ProcessEnv,
    )).toBe(false);
  });
});

describe('isPromptTraceEnabled', () => {
  it('默认随 phaseTrace 开启', () => {
    expect(isPromptTraceEnabled(
      { ...DEFAULT_CONFIG, phaseTrace: true },
      {} as NodeJS.ProcessEnv,
    )).toBe(true);
  });

  it('可单独用 ZHIN_AGENT_PROMPT_TRACE 开启', () => {
    expect(isPromptTraceEnabled(
      { ...DEFAULT_CONFIG, phaseTrace: false, promptTrace: false },
      { ZHIN_AGENT_PROMPT_TRACE: '1' } as NodeJS.ProcessEnv,
    )).toBe(true);
  });

  it('promptTrace=false 且未设环境变量时应关闭', () => {
    expect(isPromptTraceEnabled(
      { ...DEFAULT_CONFIG, phaseTrace: false, promptTrace: false },
      {} as NodeJS.ProcessEnv,
    )).toBe(false);
  });
});

describe('isPromptCacheEnabled', () => {
  it('未配置时默认开启（supported sdk）', () => {
    expect(isPromptCacheEnabled({}, 'anthropic')).toBe(true);
    expect(isPromptCacheEnabled({}, 'openai')).toBe(true);
    expect(isPromptCacheEnabled({}, 'openai-compatible')).toBe(true);
    expect(isPromptCacheEnabled({}, 'google')).toBe(true);
    expect(isPromptCacheEnabled({}, 'deepseek')).toBe(true);
  });

  it('anthropic / openai / openai-compatible / google / deepseek 默认开启', () => {
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'anthropic')).toBe(true);
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'openai')).toBe(true);
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'openai-compatible')).toBe(true);
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'google')).toBe(true);
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'deepseek')).toBe(true);
  });

  it('显式 promptCache: false 或环境变量关闭', () => {
    expect(isPromptCacheEnabled({ promptCache: false }, 'anthropic')).toBe(false);
    expect(isPromptCacheEnabled({ promptCache: false }, 'google')).toBe(false);
    expect(isPromptCacheEnabled({ promptCache: false }, 'deepseek')).toBe(false);
    expect(isPromptCacheEnabled({}, 'anthropic', { ZHIN_AGENT_PROMPT_CACHE: '0' } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('不支持的 sdk 关闭', () => {
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, 'ollama')).toBe(false);
    expect(isPromptCacheEnabled(DEFAULT_CONFIG, undefined)).toBe(false);
  });

  it('buildAgentPromptCacheStreamOptions 生成 OpenAI cache key 并支持 scenePrefixDigest', () => {
    const opts = buildAgentPromptCacheStreamOptions(DEFAULT_CONFIG, {
      modelSdk: 'openai',
      provider: 'aihub',
      modelId: 'Glm-4.7',
      label: 'orchestrator',
    });
    expect(opts.promptCache).toBe(true);
    expect(opts.promptCacheKey).toBe('zhin:orchestrator:aihub:Glm-4.7');
    expect(opts.promptCacheRetention).toBe('in_memory');

    const withDigest = buildAgentPromptCacheStreamOptions(DEFAULT_CONFIG, {
      modelSdk: 'deepseek',
      provider: 'deepseek',
      modelId: 'deepseek-chat',
      label: 'chat',
      scenePrefixDigest: 'abc123def456',
    });
    expect(withDigest.promptCache).toBe(true);
    expect(withDigest.promptCacheKey).toBe('zhin:chat:deepseek:deepseek-chat:abc123def456');

    const gemini = buildAgentPromptCacheStreamOptions(DEFAULT_CONFIG, {
      modelSdk: 'google',
      provider: 'google',
      modelId: 'gemini-2.5-flash',
      label: 'chat',
    });
    expect(gemini.promptCache).toBe(true);
    expect(gemini.promptCacheKey).toBe('zhin:chat:google:gemini-2.5-flash');
  });
});

describe('resolveAiConfig orthogonal runtime wiring', () => {
  it('expands orthogonal ai config at runtime cleanly and passes validateModelRuntimeConfig', async () => {
    const resolved = await resolveAiConfig({
      ai: {
        enabled: true,
        access: { mode: 'open' },
        providers: {
          openai: { protocol: 'openai-chat', apiKey: '${OPENAI_API_KEY}' },
        },
        models: {
          chat: 'openai/gpt-4o',
        },
        persona: {
          name: 'Helper',
          style: 'concise',
        },
        triggers: {
          ambient: 'subtle',
          mentionOnly: false,
        },
        memory: { mode: 'full' },
        security: {
          profile: 'balanced',
          approval: 'ask',
          allow: ['^git status'],
          allowedTools: ['read_file'],
        },
        imPeers: ['qq:12345'],
      },
    } as never);

    expect(resolved).toBeDefined();
    expect((resolved as Record<string, unknown>).providers).toBeUndefined();
    expect((resolved as Record<string, unknown>).models).toBeUndefined();
    expect((resolved as Record<string, unknown>).security).toBeUndefined();
    expect(resolved?.agent?.execSecurity).toBe('allowlist');
    expect(resolved?.agent?.execAllowlist).toEqual(['^git status']);
    expect(resolved?.agent?.allowedTools).toEqual(['read_file']);
    expect(resolved?.trigger?.respondToAt).toBe(true);
    expect(resolved?.memory).toMatchObject({ enabled: true, semantic: { enabled: true } });
    expect(resolved?.externalPeers).toEqual([{ platform: 'qq', userId: '12345' }]);
    expect(validateModelRuntimeConfig(resolved, 'host')).toEqual([]);
  });
});
