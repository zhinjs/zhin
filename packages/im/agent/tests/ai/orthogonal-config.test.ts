import { describe, expect, it } from 'vitest';
import {
  expandOrthogonalAiConfig,
  normalizeAiConfig,
  type OrthogonalAiConfig,
} from '../../src/config/index.js';

describe('orthogonal-config', () => {
  describe('minimal / empty configs', () => {
    it('handles undefined, empty object, and empty ai block cleanly without inventing defaults', () => {
      for (const input of [undefined, {}, { ai: {} }]) {
        const result = normalizeAiConfig(input);
        expect(result.config).toEqual({});
        expect(result.deprecations).toEqual([]);
        expect(result.preservedLegacyKeys).toEqual([]);
      }

      const expanded = expandOrthogonalAiConfig({});
      expect(expanded.root).toEqual({ ai: {} });
      expect(expanded.ai).toEqual({});
      expect(expanded.agent).toEqual({});
      expect(expanded.aiPlan).toBeUndefined();
    });
  });

  describe('legacy 350-leaf config + ai.plan.yml + externalPeers normalization', () => {
    const legacyRoot = {
      locale: 'zh-CN',
      speech: {
        stt: { enabled: true, provider: 'ollama', model: 'whisper', host: 'http://127.0.0.1:11434' },
        tts: {
          enabled: true,
          provider: 'edge',
          voice: 'zh-CN-XiaoxiaoNeural',
          rate: '+10%',
          pitch: '+0Hz',
        },
      },
      assistant: {
        enabled: true,
        queue: { maxConcurrency: 4 },
        defaults: { notifyOnFailure: false },
        profile: { enabled: true, file: 'assistant.profile.yml' },
        home: { enabled: true, restUrl: 'http://ha.local:8123', restToken: '${HA_TOKEN}' },
        events: { enabled: true, rateLimitPerMinute: 30 },
      },
      mcp: {
        enabled: true,
        path: '/mcp',
        token: '${MCP_TOKEN}',
        allowUnauthenticatedLocalhost: false,
      },
      a2a: {
        enabled: true,
        path: '/a2a',
        token: '${A2A_TOKEN}',
        publicUrl: 'https://bot.example/a2a',
        mailbox: {
          enabled: true,
          path: '/a2a/mailbox',
          secret: '${A2A_MAILBOX_SECRET}',
          maxBodyBytes: 262_144,
          peers: [
            {
              actor: 'coder-peer',
              url: 'https://coder.example/a2a/mailbox',
              token: '${CODER_TOKEN}',
              timeoutMs: 25_000,
              authorityCeiling: {
                maxTrust: 'trusted',
                tools: { kind: 'only', names: ['read_file', 'grep'] },
                defaultBudget: { modelCalls: 8, tokens: 40_000, wallMs: 60_000, sideEffects: 2 },
              },
            },
          ],
        },
      },
      ai: {
        enabled: true,
        venues: [
          {
            id: 'war-room',
            label: 'War Room',
            conversation: { platform: 'icqq', sceneType: 'group', sceneId: '10001' },
            members: [
              { agent: 'zhin', botEndpoint: 'icqq-main', aliases: ['小智'] },
              { agent: 'researcher', botEndpoint: 'icqq-sub' },
            ],
            visibility: 'visible',
          },
        ],
        externalPeers: [
          { platform: 'icqq', userId: '888888', label: 'NeighborBot' },
          { platform: 'qq', userId: 'bot-peer-2' },
        ],
        providers: {
          legacyOpenRouter: {
            sdk: 'openai-compatible',
            host: 'https://openrouter.ai/api/v1',
            secretRef: 'env://OPENROUTER_API_KEY',
            models: ['openrouter/free'],
          },
        },
        agents: {
          zhin: {
            nickname: '小智',
            provider: 'legacyOpenRouter',
            model: 'openrouter/free',
            mcpServers: ['github'],
            priority: 10,
            match: { scene: 'group' },
          },
          planner: {
            nickname: '规划师',
            provider: 'legacyOpenRouter',
            model: 'openrouter/free',
            mcpServers: [{ name: 'github', permit: { default: 'deny', tools: { get_me: 'everyone' } } }],
          },
        },
        mcpServers: [
          {
            name: 'github',
            transport: 'streamable-http',
            url: 'https://mcp.example/github',
            headers: { Authorization: 'Bearer ${GITHUB_MCP_TOKEN}' },
            permit: { readOnly: 'everyone', default: 'owner@global' },
          },
        ],
        githubMcp: { enabled: false, token: '${GITHUB_TOKEN}' },
        imageGeneration: {
          provider: 'openai',
          defaultModel: 'gpt-image-1',
          watermarkEnabled: false,
        },
        imageStorage: { accountId: 'cf-1', bucket: 'zhin-assets' },
        personalPrincipals: { master: [{ platform: 'icqq', userId: '1659488338' }] },
        access: { mode: 'whitelist', users: ['1659488338'], groups: ['10001'] },
        sessions: { maxHistory: 200, useDatabase: true, coldStartMaxMessages: 40 },
        context: {
          enabled: true,
          maxRecentMessages: 80,
          historyTokens: { group: 8000, private: 12000, masterPrivate: 24000 },
          maxMessagesBeforeSummary: 60,
          keepAfterSummary: 12,
          maxContextTokens: 16000,
          summaryPrompt: 'Summarize concisely',
        },
        multimodal: {
          enabled: true,
          maxFileBytes: 10_485_760,
          image: { preferNativeVision: true },
          audio: { strategy: 'transcribe' },
          perception: {
            provider: 'google',
            model: 'gemini-2.5-flash',
            kinds: ['image', 'file'],
            maxChars: 600,
            timeoutMs: 20_000,
          },
        },
        memory: {
          enabled: true,
          semantic: {
            enabled: true,
            autoConsolidate: false,
            recall: { enabled: true, topK: 6, maxTokens: 500 },
          },
          budgets: { session: 8000, platform: 4000, global: 4000, daily: 2000 },
        },
        knowledge: { baseDir: './knowledge' },
        usage: { retentionDays: 30 },
        audit: { retentionDays: 14 },
        allowedTools: ['read_file'],
        disabledTools: ['legacy_noop'],
        toolSearch: true,
        memoryMcp: false,
        trigger: {
          enabled: true,
          prefixes: ['ai:', '#'],
          respondToAt: true,
          respondToPrivate: true,
          keywords: ['小智', '帮我看下'],
          ignorePrefixes: ['/', '!'],
          timeout: 90_000,
          thinkingMessage: '思考中...',
          ambient: {
            conversations: ['icqq:10001'],
            quietMs: 3500,
            cooldownMs: 90_000,
            maxPerHour: 4,
            judgeIntervalMs: 20_000,
            conversationWindowMs: 180_000,
            minConfidence: 0.55,
            mode: 'active',
          },
          sceneEvents: {
            conversations: ['icqq:10001'],
            coalesceMs: 4000,
            minIntervalMs: 15_000,
          },
        },
        agent: {
          persona: '你是一个可靠的生活与研发助手。\n\nStyle: concise and calm',
          chatModel: 'legacyOpenRouter/openrouter/free',
          visionModel: 'google/gemini-2.5-flash',
          execSecurity: 'allowlist',
          execPreset: 'readonly',
          execApprovalMode: 'ask',
          execAllowlist: ['^git status', '^ls '],
          disabledTools: ['bash'],
          allowedTools: ['read_file', 'grep'],
          network: { enabled: true, allowedDomains: ['api.github.com'] },
          masterShell: 'isolated',
          masterShellApprovalMode: 'auto',
          injectionGuard: { outboundCheck: 'redact', trustedOutputTools: ['weather'] },
          toolHardGate: { allowFunds: false, approvalTimeoutMs: 120_000 },
          approval: { adminSelfApprove: false },
          maxIterations: 18,
          maxSubagentIterations: 20,
          timeout: 120_000,
          maxTools: 16,
          toolBudget: { maxTotalIterations: 48, failureStreakLimit: 3 },
          usageQuota: { perUserTokens: 100_000, exemptOwner: true },
          rateLimit: { maxRequestsPerMinute: 20, cooldownSeconds: 5 },
          schedule: { budget: { maxTokens: 32_000, maxToolCalls: 15 } },
          toolExecution: 'tiered',
          deferredTools: { discoverTopK: 8, maxLoadedPerSession: 24 },
          reactions: { cooldownMs: 300_000, probability: 0.25 },
          mailbox: { groupMode: 'supersede', ttlMs: 180_000, maxQueuedTurns: 5 },
          steeringMode: 'one-at-a-time',
          followUpMode: 'all',
          providerResilience: { maxRetries: 3, requestTimeoutMs: 45_000 },
          modelHarness: { services: { openai: { defaults: { emptyReplyRetries: 1 } } } },
          modelSizeHint: 'large',
          skillInstructionMaxChars: 6000,
          promptCache: true,
          promptCacheRetention: '24h',
          promptCacheKeyPrefix: 'zhin-prod',
          contextTokens: 64_000,
          maxHistoryShare: 0.5,
          contextTailMessageLimit: 30,
          compaction: { enabled: true, auto: true, keepRecentTokens: 16_000 },
          contextPaths: ['~/AGENTS.md'],
          systemPromptMaxChars: 80_000,
          toneAwareness: true,
          phaseTrace: true,
          promptTrace: true,
          promptTraceVerbose: false,
          recordRequestBodies: true,
          gitStatus: true,
          thinkingPreview: true,
          thinkingPreviewMaxLength: 180,
          outputSchema: 'segments',
          maxSkills: 10,
          policyDenialStopAfter: 2,
          deferredToolMaxResults: 5,
          taskExecApprovalMode: 'ask',
          preExecTimeout: 5000,
        },
      },
    };

    const legacyPlan = {
      version: 1,
      services: {
        openai: {
          driver: 'openai',
          options: { baseUrl: 'https://api.openai.com/v1' },
          models: {
            'gpt-5': { id: 'gpt-5', kinds: ['language'], protocol: 'openai-responses' },
            'gpt-5-mini': { id: 'gpt-5-mini', kinds: ['language'], protocol: 'openai-responses' },
            'gpt-image-1': { id: 'gpt-image-1', kinds: ['image'], protocol: 'openai-images' },
          },
        },
        anthropic: {
          driver: 'anthropic',
          options: { baseUrl: 'https://api.anthropic.com/v1' },
          models: {
            'claude-sonnet-4-5': {
              id: 'claude-sonnet-4-5',
              kinds: ['language'],
              protocol: 'anthropic-messages',
            },
          },
        },
      },
      accounts: {
        'openai-main': {
          service: 'openai',
          auth: { method: 'api-key', source: 'env://OPENAI_API_KEY' },
        },
        'anthropic-main': {
          service: 'anthropic',
          auth: { method: 'api-key', source: 'env://ANTHROPIC_API_KEY' },
        },
      },
      profiles: {
        'openai:gpt-5': { account: 'openai-main', model: 'gpt-5' },
        'openai:gpt-5-mini': { account: 'openai-main', model: 'gpt-5-mini' },
        'openai:gpt-image-1': { account: 'openai-main', model: 'gpt-image-1' },
        'anthropic:claude-sonnet-4-5': { account: 'anthropic-main', model: 'claude-sonnet-4-5' },
      },
      purposes: {
        chat: {
          profile: 'openai:gpt-5',
          fallbacks: ['anthropic:claude-sonnet-4-5'],
        },
        summary: 'openai:gpt-5-mini',
        perception: {
          profile: 'openai:gpt-5',
          fallbacks: ['anthropic:claude-sonnet-4-5'],
        },
        image: 'openai:gpt-image-1',
        agents: {
          researcher: {
            profile: 'anthropic:claude-sonnet-4-5',
            fallbacks: ['openai:gpt-5'],
          },
        },
        adapters: {
          qq: { chat: 'openai:gpt-5-mini' },
        },
        decisions: {
          ambient: {
            mode: 'active',
            profile: 'openai:gpt-5-mini',
            minConfidence: 0.6,
            timeoutMs: 2500,
          },
          tools: { mode: 'active', profile: 'openai:gpt-5-mini' },
        },
      },
    };

    it('normalizes into clean Layer 1/2 config with accurate deprecations and preserved keys', () => {
      const result = normalizeAiConfig(legacyRoot, legacyPlan);
      const { config, deprecations, preservedLegacyKeys } = result;

      // Layer 1: providers
      expect(config.providers?.openai).toEqual({
        protocol: 'openai-responses',
        apiKey: 'env://OPENAI_API_KEY',
        baseUrl: 'https://api.openai.com/v1',
        account: 'openai-main',
        models: ['gpt-5', 'gpt-5-mini', 'gpt-image-1'],
      });
      expect(config.providers?.anthropic).toEqual({
        protocol: 'anthropic',
        apiKey: 'env://ANTHROPIC_API_KEY',
        baseUrl: 'https://api.anthropic.com/v1',
        account: 'anthropic-main',
        models: ['claude-sonnet-4-5'],
      });
      expect(config.providers?.legacyOpenRouter).toEqual({
        protocol: 'openai-compatible',
        apiKey: 'env://OPENROUTER_API_KEY',
        baseUrl: 'https://openrouter.ai/api/v1',
        models: ['openrouter/free'],
      });

      // Layer 1: models (single refs + fallback chains + overrides)
      expect(config.models?.chat).toEqual(['openai/gpt-5', 'anthropic/claude-sonnet-4-5']);
      expect(config.models?.fast).toBe('openai/gpt-5-mini');
      expect(config.models?.vision).toEqual(['openai/gpt-5', 'anthropic/claude-sonnet-4-5']);
      expect(config.models?.image).toBe('openai/gpt-image-1');
      expect(config.models?.voice).toEqual({
        stt: 'ollama/whisper',
        tts: 'edge/zh-CN-XiaoxiaoNeural',
      });
      expect(config.models?.overrides?.agents).toEqual({
        researcher: ['anthropic/claude-sonnet-4-5', 'openai/gpt-5'],
        planner: 'legacyOpenRouter/openrouter/free',
      });
      expect(config.models?.overrides?.adapters).toEqual({ qq: 'openai/gpt-5-mini' });
      expect(config.models?.overrides?.decisions).toEqual({ tools: 'openai/gpt-5-mini' });

      // Layer 1: persona
      expect(config.persona).toEqual({
        name: '小智',
        style: 'concise and calm',
        language: 'zh-CN',
        instructions: '你是一个可靠的生活与研发助手。',
      });

      // Layer 1: triggers
      expect(config.triggers).toEqual({
        ambient: 'active',
        mentionOnly: false,
        keywords: ['小智', '帮我看下'],
      });

      // Layer 1: memory
      expect(config.memory).toEqual({ mode: 'full' });

      // Layer 1: security
      expect(config.security).toEqual({
        profile: 'developer',
        approval: 'ask',
        allow: ['^git status', '^ls'],
        allowedTools: ['read_file', 'grep'],
        deny: ['bash', 'legacy_noop'],
      });

      // Layer 1: mcp + venues
      expect(config.mcp).toEqual([
        {
          name: 'github',
          transport: 'streamable-http',
          url: 'https://mcp.example/github',
          headers: { Authorization: 'Bearer ${GITHUB_MCP_TOKEN}' },
          permit: { readOnly: 'everyone', default: 'owner@global' },
          agents: [
            'zhin',
            { name: 'planner', permit: { default: 'deny', tools: { get_me: 'everyone' } } },
          ],
        },
      ]);
      expect(config.venues).toHaveLength(1);
      expect(config.venues?.[0]?.id).toBe('war-room');

      // Layer 1: explicit IM vs A2A peer separation
      expect(config.imPeers).toEqual(['icqq:888888', 'qq:bot-peer-2']);
      expect(config.a2a?.peers).toEqual([
        {
          id: 'coder-peer',
          url: 'https://coder.example/a2a/mailbox',
          auth: { type: 'bearer', token: '${CODER_TOKEN}' },
          timeoutMs: 25_000,
          authorityCeiling: {
            maxTrust: 'trusted',
            tools: { kind: 'only', names: ['read_file', 'grep'] },
            defaultBudget: { modelCalls: 8, tokens: 40_000, wallMs: 60_000, sideEffects: 2 },
          },
          budgetCeiling: { modelCalls: 8, tokens: 40_000, wallMs: 60_000, sideEffects: 2 },
        },
      ]);

      // Layer 2: advanced
      expect(config.advanced?.budget?.maxIterations).toBe(18);
      expect(config.advanced?.budget?.toolBudget?.maxTotalIterations).toBe(48);
      expect(config.advanced?.queue?.mailbox?.groupMode).toBe('supersede');
      expect(config.advanced?.queue?.ambientTuning?.conversations).toEqual(['icqq:10001']);
      expect(config.advanced?.queue?.ambientTuning?.timeoutMs).toBe(2500);
      expect(config.advanced?.resilience?.promptCacheRetention).toBe('24h');
      expect(config.advanced?.context?.summaryThreshold).toBe(60);
      expect(config.advanced?.context?.semanticAutoConsolidate).toBe(false);
      expect(config.advanced?.context?.semanticRecall).toEqual({
        enabled: true,
        topK: 6,
        maxTokens: 500,
      });
      expect(config.advanced?.debug?.phaseTrace).toBe(true);
      expect(config.advanced?.debug?.usageRetentionDays).toBe(30);

      // Deprecation notices
      const deprecationPaths = deprecations.map((item) => item.path);
      expect(deprecationPaths).toEqual(
        expect.arrayContaining([
          'ai.plan',
          'ai.providers',
          'ai.externalPeers',
          'a2a.mailbox.peers',
          'ai.agents.zhin.model',
          'ai.agents.zhin.priority',
          'ai.agents.zhin.match',
          'ai.agents.planner.model',
          'ai.agent.chatModel',
          'ai.agent.visionModel',
          'ai.agent.maxSkills',
          'ai.agent.policyDenialStopAfter',
          'ai.agent.deferredToolMaxResults',
          'ai.agent.taskExecApprovalMode',
          'ai.agent.preExecTimeout',
          'ai.allowedTools',
          'ai.disabledTools',
          'ai.toolSearch',
          'ai.memoryMcp',
          'ai.context.maxMessagesBeforeSummary',
          'ai.trigger.ambient.minConfidence',
          'ai.trigger.ambient.mode',
          'purposes.decisions.ambient',
          'ai.imageGeneration',
          'assistant.queue',
        ]),
      );

      // Preserved legacy keys
      expect(preservedLegacyKeys).toEqual(
        expect.arrayContaining([
          'assistant.home',
          'mcp.enabled',
          'a2a.token',
          'a2a.mailbox.secret',
          'ai.access',
          'ai.githubMcp',
          'ai.imageStorage',
          'ai.agent.injectionGuard',
          'ai.agent.toolHardGate',
          'ai.agent.network',
          'speech.tts.rate',
          'ai.externalPeers[0].label',
        ]),
      );
    });
  });

  describe('lossless round-trip normalizeAiConfig -> expandOrthogonalAiConfig', () => {
    it('round-trips a full Layer 1 + Layer 2 orthogonal configuration faithfully', () => {
      const original: OrthogonalAiConfig = {
        providers: {
          openai: {
            protocol: 'openai-responses',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'env://OPENAI_API_KEY',
            models: ['gpt-5', 'gpt-5-mini', 'gpt-image-1'],
          },
          anthropic: {
            protocol: 'anthropic',
            baseUrl: 'https://api.anthropic.com/v1',
            apiKey: 'env://ANTHROPIC_API_KEY',
            account: 'claude-main',
            models: ['claude-sonnet-4-5'],
          },
          ollama: {
            protocol: 'ollama',
            baseUrl: 'http://127.0.0.1:11434',
            models: ['qwen3:8b'],
          },
          cloudflare: {
            protocol: 'openai-compatible',
            baseUrl: 'https://api.cloudflare.com/client/v4/accounts/acc-1/ai/v1',
            apiKey: 'env://CF_TOKEN',
            models: ['@cf/zai-org/glm-4.7-flash'],
          },
        },
        models: {
          chat: ['openai/gpt-5', 'anthropic/claude-sonnet-4-5'],
          fast: 'ollama/qwen3:8b',
          vision: ['openai/gpt-5', 'cloudflare/@cf/zai-org/glm-4.7-flash'],
          image: 'openai/gpt-image-1',
          voice: {
            stt: 'openai/whisper-1',
            tts: 'edge/zh-CN-XiaoxiaoNeural',
          },
          overrides: {
            agents: {
              researcher: ['anthropic/claude-sonnet-4-5', 'openai/gpt-5'],
            },
            adapters: {
              qq: 'openai/gpt-5-mini',
            },
          },
        },
        persona: {
          name: 'Zhin',
          style: 'direct and structured',
          language: 'zh-CN',
          instructions: 'Assist with engineering and daily reminders.',
        },
        triggers: {
          ambient: 'subtle',
          mentionOnly: false,
          keywords: ['zhin', 'help'],
        },
        memory: {
          mode: 'full',
        },
        security: {
          profile: 'balanced',
          approval: 'ask',
          allow: ['^git status', '^pnpm test'],
          deny: ['write_file'],
        },
        mcp: [
          {
            name: 'github',
            transport: 'streamable-http',
            url: 'https://mcp.example/github',
            agents: ['zhin'],
          },
        ],
        venues: [
          {
            id: 'dev-venue',
            conversation: { platform: 'qq', sceneType: 'group', sceneId: '20002' },
            members: [{ agent: 'zhin', botEndpoint: 'qq-primary' }],
          },
        ],
        imPeers: ['icqq:123456', 'qq:other-bot'],
        a2a: {
          peers: [
            {
              id: 'remote-coder',
              url: 'https://coder.example/a2a',
              authorityCeiling: {
                maxTrust: 'trusted',
                tools: { kind: 'only', names: ['read_file'] },
              },
              budgetCeiling: { modelCalls: 12, tokens: 50_000 },
            },
          ],
        },
        advanced: {
          budget: {
            maxIterations: 24,
            toolBudget: { maxTotalIterations: 60, failureStreakLimit: 4 },
          },
          queue: {
            mailbox: { groupMode: 'fifo', ttlMs: 120_000 },
            steeringMode: 'all',
            triggerPrefixes: ['ai:'],
          },
          resilience: {
            providerResilience: { maxRetries: 4 },
            promptCache: true,
          },
          context: {
            historyTokens: { group: 10_000, private: 16_000 },
            summaryThreshold: 40,
            compaction: { enabled: true, thresholdRatio: 0.75 },
          },
          debug: {
            phaseTrace: true,
            promptTrace: true,
            recordRequestBodies: false,
          },
        },
      };

      const expanded = expandOrthogonalAiConfig(original);

      // Verify expanded runtime shapes directly
      expect(expanded.agent.execSecurity).toBe('allowlist');
      expect(expanded.agent.execPreset).toBe('readonly');
      expect(expanded.agent.execApprovalMode).toBe('ask');
      expect(expanded.agent.execAllowlist).toEqual(['^git status', '^pnpm test']);
      expect(expanded.agent.disabledTools).toEqual(['write_file']);
      expect(expanded.agent.maxIterations).toBe(24);
      expect(expanded.agent.mailbox).toEqual({ groupMode: 'fifo', ttlMs: 120_000 });
      expect(expanded.agent.phaseTrace).toBe(true);
      expect(expanded.ai.externalPeers).toEqual([
        { platform: 'icqq', userId: '123456' },
        { platform: 'qq', userId: 'other-bot' },
      ]);
      expect(expanded.root.a2a?.peers).toEqual(original.a2a?.peers);
      expect(expanded.root.a2a?.mailbox?.peers).toEqual([
        {
          actor: 'remote-coder',
          url: 'https://coder.example/a2a',
          authorityCeiling: {
            maxTrust: 'trusted',
            tools: { kind: 'only', names: ['read_file'] },
            defaultBudget: { modelCalls: 12, tokens: 50_000 },
          },
        },
      ]);

      // Round-trip back to OrthogonalAiConfig
      const roundTripped = normalizeAiConfig(expanded.root, expanded.aiPlan);
      expect(roundTripped.config).toEqual(original);
    });

    it('maps and round-trips all ambient enum levels and numeric threshold boundaries', () => {
      for (const level of ['off', 'subtle', 'active'] as const) {
        const expanded = expandOrthogonalAiConfig({ triggers: { ambient: level } });
        const normalized = normalizeAiConfig(expanded.root, expanded.aiPlan);
        expect(normalized.config.triggers?.ambient).toBe(level);
        expect(normalized.config.advanced).toBeUndefined();
      }

      // Numeric threshold boundaries
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], minConfidence: 0.5 } } } })
          .config.triggers?.ambient,
      ).toBe('active');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], minConfidence: 0.7 } } } })
          .config.triggers?.ambient,
      ).toBe('active');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], minConfidence: 0.75 } } } })
          .config.triggers?.ambient,
      ).toBe('subtle');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], minConfidence: 0.9 } } } })
          .config.triggers?.ambient,
      ).toBe('subtle');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], minConfidence: 1.0 } } } })
          .config.triggers?.ambient,
      ).toBe('off');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: ['*'], mode: 'shadow' } } } })
          .config.triggers?.ambient,
      ).toBe('off');
      expect(
        normalizeAiConfig({ ai: { trigger: { ambient: { conversations: [] } } } })
          .config.triggers?.ambient,
      ).toBe('off');
    });

    it('maps and round-trips all memory.mode values cleanly without advanced leakage', () => {
      for (const mode of ['off', 'session', 'standard', 'full'] as const) {
        const expanded = expandOrthogonalAiConfig({ memory: { mode } });
        const normalized = normalizeAiConfig(expanded.root, expanded.aiPlan);
        expect(normalized.config.memory).toEqual({ mode });
        expect(normalized.config.advanced).toBeUndefined();
      }
    });

    it('maps and round-trips all security profile and approval combinations', () => {
      for (const profile of ['strict', 'balanced', 'developer'] as const) {
        for (const approval of ['auto', 'ask', 'deny'] as const) {
          const input: OrthogonalAiConfig = {
            security: {
              profile,
              approval,
              allow: ['^git log'],
              deny: ['dangerous_tool'],
            },
          };
          const expanded = expandOrthogonalAiConfig(input);
          const normalized = normalizeAiConfig(expanded.root, expanded.aiPlan);
          expect(normalized.config.security).toEqual(input.security);
          expect(normalized.preservedLegacyKeys).toEqual([]);
        }
      }

      // Legacy bypass approval maps to auto with deprecation notice
      const bypassResult = normalizeAiConfig({
        ai: { agent: { execSecurity: 'allowlist', execApprovalMode: 'bypass' } },
      });
      expect(bypassResult.config.security).toEqual({ profile: 'balanced', approval: 'auto' });
      expect(bypassResult.deprecations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: 'ai.agent.execApprovalMode',
            replacement: 'security.approval',
            severity: 'deprecated',
          }),
        ]),
      );
    });

    it('keeps imPeers and a2a.peers strictly isolated across expansion and normalization', () => {
      const input: OrthogonalAiConfig = {
        imPeers: ['icqq:1001', 'discord:bot-9'],
        a2a: {
          peers: [
            {
              id: 'agent-mesh-peer',
              url: 'https://mesh.example/a2a',
              authorityCeiling: { maxTrust: 'stranger', tools: { kind: 'none' } },
              budgetCeiling: { tokens: 10_000, modelCalls: 4 },
            },
          ],
        },
      };

      const expanded = expandOrthogonalAiConfig(input);
      expect(expanded.ai.externalPeers).toEqual([
        { platform: 'icqq', userId: '1001' },
        { platform: 'discord', userId: 'bot-9' },
      ]);
      expect(expanded.root.a2a?.peers?.map((peer) => peer.id)).toEqual(['agent-mesh-peer']);
      expect(expanded.root.a2a?.mailbox?.peers?.map((peer) => peer.actor)).toEqual([
        'agent-mesh-peer',
      ]);

      const roundTripped = normalizeAiConfig(expanded.root, expanded.aiPlan);
      expect(roundTripped.config.imPeers).toEqual(['icqq:1001', 'discord:bot-9']);
      expect(roundTripped.config.a2a?.peers).toEqual(input.a2a?.peers);
      expect(roundTripped.deprecations).toEqual([
        expect.objectContaining({
          path: 'ai.externalPeers',
          replacement: 'imPeers',
          severity: 'migrated',
        }),
      ]);
    });

    it('supports mentionOnly boolean fidelity, record-form MCP, oauth providers, and scoped overrides', () => {
      const input: OrthogonalAiConfig = {
        providers: {
          codex: {
            protocol: 'openai-responses',
            account: 'oauth',
          },
        },
        models: {
          chat: 'codex/gpt-5.3-codex',
          voice: 'openai/whisper-1',
          overrides: {
            'agent:planner': ['codex/gpt-5.3-codex', 'codex/gpt-5-mini'],
            'scene:qq:group:99': 'codex/gpt-5-mini',
          },
        },
        triggers: {
          mentionOnly: true,
        },
        mcp: {
          fs: {
            transport: 'stdio',
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
            agents: ['zhin'],
          },
        },
      };

      const expanded = expandOrthogonalAiConfig(input);
      expect(expanded.ai.trigger?.prefixes).toEqual([]);
      expect(expanded.ai.trigger?.respondToAt).toBe(true);
      expect(expanded.root.speech?.stt).toEqual({
        enabled: true,
        provider: 'openai',
        model: 'whisper-1',
      });
      expect(expanded.ai.mcpServers).toEqual([
        {
          name: 'fs',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
        },
      ]);
      expect(expanded.ai.agents?.zhin?.mcpServers).toEqual(['fs']);

      const roundTripped = normalizeAiConfig(expanded.root, expanded.aiPlan);
      expect(roundTripped.config.providers?.codex?.account).toBe('oauth');
      expect(roundTripped.config.triggers?.mentionOnly).toBe(true);
      expect(roundTripped.config.models?.chat).toBe('codex/gpt-5.3-codex');
      expect(roundTripped.config.models?.voice).toEqual({ stt: 'openai/whisper-1' });
      expect(roundTripped.config.models?.overrides?.agents).toEqual({
        planner: ['codex/gpt-5.3-codex', 'codex/gpt-5-mini'],
      });
      expect(roundTripped.config.models?.overrides?.scenes).toEqual({
        'qq:group:99': 'codex/gpt-5-mini',
      });
      expect(roundTripped.config.mcp).toEqual([
        {
          name: 'fs',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
          agents: ['zhin'],
        },
      ]);
    });

    it('fixes CodeQL URL host check, driver/protocol mappings, multi-account OAuth, trigger flags, minConfidence, and deny precedence', () => {
      // 1. CodeQL URL host check: malicious query/subdomain does not get treated as official api.openai.com
      const spoofedQuery = expandOrthogonalAiConfig({
        providers: {
          spoofed: { protocol: 'openai-chat', baseUrl: 'https://evil.example/?api.openai.com', apiKey: 'k' },
          spoofedSub: { protocol: 'openai-chat', baseUrl: 'https://api.openai.com.evil.example/v1', apiKey: 'k' },
          official: { protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1', apiKey: 'k' },
        },
        models: { chat: 'official/gpt-4o' },
      });
      expect((spoofedQuery.aiPlan as any).services.spoofed.driver).toBe('openai-compatible');
      expect((spoofedQuery.aiPlan as any).services.spoofedSub.driver).toBe('openai-compatible');
      expect((spoofedQuery.aiPlan as any).services.official.driver).toBe('openai');

      // 2. Driver/protocol mappings for codex-responses, antigravity, claude-subscription, cloudflare
      const mapped = expandOrthogonalAiConfig({
        providers: {
          codex: { protocol: 'codex-responses', account: 'work-acct', auth: 'oauth' },
          anti: { protocol: 'antigravity-generate-content', account: 'anti-acct', auth: 'oauth' },
          claude: { protocol: 'claude-subscription', account: 'oauth' },
          cf: { protocol: 'cloudflare', apiKey: '${CF_KEY}' },
        },
        models: { chat: 'codex/gpt-5.3-codex' },
      });
      const plan = mapped.aiPlan as any;
      expect(plan.services.codex.driver).toBe('codex-subscription');
      expect(plan.services.anti.driver).toBe('antigravity');
      expect(plan.services.claude.driver).toBe('claude-subscription');
      expect(plan.services.claude.models['claude-sonnet'] ?? Object.values(plan.services.claude.models)).toBeDefined();
      expect(plan.services.cf.driver).toBe('cloudflare');
      expect(plan.accounts['work-acct'].auth).toEqual({ method: 'oauth' });
      expect(plan.accounts['anti-acct'].auth).toEqual({ method: 'oauth' });

      // 3. Multi-account OAuth survives normalize -> expand round-trip
      const multiNorm = normalizeAiConfig({}, {
        services: {
          codexSvc: {
            driver: 'codex-subscription',
            models: { 'gpt-5.3-codex': { id: 'gpt-5.3-codex', kinds: ['language'], protocol: 'codex-responses' } },
          },
        },
        accounts: {
          'codex-work': { service: 'codexSvc', auth: { method: 'oauth' } },
          'codex-personal': { service: 'codexSvc', auth: { method: 'oauth' } },
        },
        profiles: {
          work: { account: 'codex-work', model: 'gpt-5.3-codex' },
        },
        purposes: { chat: 'work' },
      });
      expect(multiNorm.config.providers?.['codex-work']?.protocol).toBe('codex-responses');
      expect(multiNorm.config.providers?.['codex-personal']?.protocol).toBe('codex-responses');
      const reExpanded = expandOrthogonalAiConfig(multiNorm.config);
      expect((reExpanded.aiPlan as any).accounts['codex-work'].auth).toEqual({ method: 'oauth' });
      expect((reExpanded.aiPlan as any).accounts['codex-personal'].auth).toEqual({ method: 'oauth' });

      // 4. Preserve trigger.enabled: false, respondToAt: false, custom minConfidence, separate allowedTools, and deny precedence
      const preservedFlags = normalizeAiConfig({
        ai: {
          trigger: {
            enabled: false,
            respondToAt: false,
            prefixes: ['!'],
            ambient: { conversations: ['*'], minConfidence: 0.55 },
          },
          agent: {
            execSecurity: 'deny',
            masterShell: 'isolated',
            execPreset: 'development',
            execAllowlist: ['^ls'],
            allowedTools: ['weather'],
          },
        },
      });
      expect(preservedFlags.config.triggers?.enabled).toBe(false);
      expect(preservedFlags.config.triggers?.respondToAt).toBe(false);
      expect(preservedFlags.config.advanced?.queue?.ambientTuning?.minConfidence).toBe(0.55);
      expect(preservedFlags.config.security).toEqual({
        profile: 'strict',
        allow: ['^ls'],
        allowedTools: ['weather'],
      });

      const expandedFlags = expandOrthogonalAiConfig(preservedFlags.config);
      expect(expandedFlags.ai.trigger?.enabled).toBe(false);
      expect(expandedFlags.ai.trigger?.respondToAt).toBe(false);
      expect(expandedFlags.ai.trigger?.ambient?.minConfidence).toBe(0.55);
      expect(expandedFlags.agent.execSecurity).toBe('deny');
      expect(expandedFlags.agent.execAllowlist).toEqual(['^ls']);
      expect(expandedFlags.agent.allowedTools).toEqual(['weather']);
    });
  });
});
