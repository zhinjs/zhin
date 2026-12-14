import { describe, expect, it } from 'vitest';
import { agentToolsToLlmTools, type AgentTool } from '@zhin.js/ai';
import { toolInputSchemaToParameters, type AgentToolDefinition } from '@zhin.js/tool';
import { DEFAULT_CONFIG } from '../../src/config/index.js';
import { REPLY_LANGUAGE_RULE } from '../../src/prompt/rules/reply-language.js';
import { buildRichSystemPromptParts, type RichSystemPromptContext } from '../../src/prompt/system-prompt.js';
import { createNativeImageToolFeature } from '../../src/plugin-runtime/native-image-tool.js';
import { createNativeInteractionToolFeatures } from '../../src/plugin-runtime/native-interaction-tools.js';
import { createNativeSemanticMemoryToolFeatures, SemanticMemoryRuntime } from '../../src/plugin-runtime/native-semantic-memory-tools.js';
import { createNativeSelfProfileToolFeatures } from '../../src/plugin-runtime/native-self-profile-tools.js';
import { createNativeSelfChangeToolFeatures } from '../../src/plugin-runtime/native-self-change-tools.js';
import { createNativeTodoToolFeatures, type TodoStore } from '../../src/plugin-runtime/native-todo-tools.js';
import { createNativeFileToolFeatures } from '../../src/plugin-runtime/native-file-tools.js';
import { createNativeWebToolFeatures } from '../../src/plugin-runtime/native-web-tools.js';
import { NativeBashToolFeature } from '../../src/plugin-runtime/native-bash-tool.js';
import { createNativeKnowledgeToolFeature, type KnowledgeIndex } from '../../src/plugin-runtime/native-knowledge-tool.js';
import { createNativeLocalAssetsToolFeature } from '../../src/plugin-runtime/native-local-assets-tool.js';
import { createNativeGroupRuleToolFeatures } from '../../src/plugin-runtime/native-group-rule-tools.js';
import { createNativeSessionEventToolFeatures } from '../../src/plugin-runtime/native-session-event-tools.js';
import { createNativeAnnouncementToolFeatures } from '../../src/plugin-runtime/native-announcement-tools.js';
import { createNativeImageUploadToolFeature } from '../../src/plugin-runtime/native-image-upload-tool.js';
import { createConversationReferenceCapability } from '../../src/tool/conversation-reference-tool.js';
import type { LocalImageAssetStore } from '../../src/media/local-image-assets.js';
import type { ImageAssetPublisher } from '../../src/media/image-assets.js';
import type { TurnRequest } from '../../src/turn/turn-ingress.js';

function collectBuiltinToolDefinitions(): Map<string, { description: string; minimalDescription?: string; inputSchema: Record<string, any> }> {
  const map = new Map<string, { description: string; minimalDescription?: string; inputSchema: Record<string, any> }>();
  const addDef = (name: string, def: Readonly<AgentToolDefinition<any, any>>) => {
    map.set(name, {
      description: def.description,
      minimalDescription: def.minimalDescription,
      inputSchema: toolInputSchemaToParameters(def.inputSchema) as Record<string, any>,
    });
  };

  const img = createNativeImageToolFeature({ resolveInference: () => { throw new Error('unused'); } });
  addDef(img.name, img.definition);

  for (const f of createNativeInteractionToolFeatures()) addDef(f.name, f.definition);
  for (const f of createNativeSemanticMemoryToolFeatures(new SemanticMemoryRuntime())) addDef(f.name, f.definition);
  for (const f of createNativeSelfProfileToolFeatures()) addDef(f.name, f.definition);
  for (const f of createNativeSelfChangeToolFeatures({ store: () => undefined })) addDef(f.name, f.definition);

  const todoStore: TodoStore = { read: async () => [], replace: async () => {} };
  for (const f of createNativeTodoToolFeatures(todoStore)) addDef(f.name, f.definition);

  for (const f of createNativeFileToolFeatures()) addDef(f.name, f.definition);
  for (const f of createNativeWebToolFeatures()) addDef(f.name, f.definition);

  const bash = new NativeBashToolFeature();
  addDef(bash.name, bash.definition);

  const knowledgeIndex: KnowledgeIndex = {
    search: async () => ({ status: 'empty', indexedChunks: 0, matches: [] }),
  };
  const knowledge = createNativeKnowledgeToolFeature(knowledgeIndex);
  addDef(knowledge.name, knowledge.definition);

  const localAssets = createNativeLocalAssetsToolFeature({} as LocalImageAssetStore);
  addDef(localAssets.name, localAssets.definition);

  for (const f of createNativeGroupRuleToolFeatures(() => undefined)) addDef(f.name, f.definition);
  for (const f of createNativeSessionEventToolFeatures(() => undefined)) addDef(f.name, f.definition);
  for (const f of createNativeAnnouncementToolFeatures(() => undefined)) addDef(f.name, f.definition);

  const upload = createNativeImageUploadToolFeature({} as ImageAssetPublisher);
  addDef(upload.name, upload.definition);

  const refCap = createConversationReferenceCapability('builtin:test' as any, {
    input: {
      references: [{ key: 'ref:1', sourceId: 'm1', kind: 'quote' }],
    },
    ports: {
      references: { resolve: async () => ({}) },
    },
    signal: new AbortController().signal,
  } as unknown as TurnRequest);
  if (refCap) {
    map.set(refCap.name, {
      description: refCap.description,
      minimalDescription: refCap.minimalDescription,
      inputSchema: toolInputSchemaToParameters(refCap.inputSchema) as Record<string, any>,
    });
  }

  return map;
}

function toAgentTools(defs: Map<string, { description: string; minimalDescription?: string; inputSchema: Record<string, any> }>): AgentTool[] {
  return [...defs.entries()].map(([name, def]) => ({
    name,
    description: def.description,
    ...(def.minimalDescription ? { minimalDescription: def.minimalDescription } : {}),
    parameters: def.inputSchema as AgentTool['parameters'],
    execute: async () => 'ok',
  }));
}

function createBaseContext(overrides: Partial<RichSystemPromptContext> = {}): RichSystemPromptContext {
  return {
    config: DEFAULT_CONFIG,
    skillRegistry: null,
    skillsSummaryXML: '',
    activeSkillsContext: '',
    bootstrapContext: '',
    orchestratorSdk: 'openai-compatible',
    timeZone: 'UTC',
    contextWindow: 200_000,
    sceneText: 'Scene: test',
    ...overrides,
  };
}

describe('Phase 2 benchmark-driven harnessProfile', () => {
  const builtinTools = collectBuiltinToolDefinitions();

  describe('Pillar 1 — built-in tool parameter intuitiveness', () => {
    it('ensures all 13 built-in tools have intuitive parameter descriptions and bounds', () => {
      // 1. generate_image
      const genImg = builtinTools.get('generate_image')!.inputSchema.properties;
      for (const key of ['size', 'quality', 'aspect_ratio', 'image_size', 'num_steps', 'watermark_enabled']) {
        expect(genImg[key].description, `generate_image.${key}`).toBeTruthy();
      }
      expect(genImg.num_steps.minimum).toBe(1);

      // 2. ask_user
      const askUser = builtinTools.get('ask_user')!.inputSchema.properties;
      for (const key of ['question', 'type', 'options', 'default_value', 'timeout']) {
        expect(askUser[key].description, `ask_user.${key}`).toBeTruthy();
      }
      expect(askUser.options.minItems).toBe(2);
      expect(askUser.options.maxItems).toBe(20);
      expect(askUser.timeout.minimum).toBe(1);
      expect(askUser.timeout.maximum).toBe(300);

      // 3. memory_search & memory_upsert
      const memSearch = builtinTools.get('memory_search')!.inputSchema.properties;
      for (const key of ['query', 'scope', 'limit']) {
        expect(memSearch[key].description, `memory_search.${key}`).toBeTruthy();
      }
      expect(memSearch.limit.minimum).toBe(1);
      expect(memSearch.limit.maximum).toBe(20);

      const memUpsert = builtinTools.get('memory_upsert')!.inputSchema.properties;
      for (const key of ['key', 'content', 'scope', 'kind', 'tags', 'confidence']) {
        expect(memUpsert[key].description, `memory_upsert.${key}`).toBeTruthy();
      }
      expect(memUpsert.tags.maxItems).toBe(20);
      expect(memUpsert.confidence.minimum).toBe(0);
      expect(memUpsert.confidence.maximum).toBe(1);

      // 4. set_self_profile
      const selfProfile = builtinTools.get('set_self_profile')!.inputSchema.properties;
      expect(selfProfile.field.description).toBeTruthy();
      expect(selfProfile.value.description).toContain('YYYY-MM-DD');

      // 5. change_draft
      const changeDraft = builtinTools.get('change_draft')!.inputSchema.properties;
      expect(changeDraft.files.items.properties.path.description).toBeTruthy();
      expect(changeDraft.files.items.properties.content.description).toBeTruthy();
      expect(changeDraft.files.items.properties.delete.description).toBeTruthy();
      expect(changeDraft.config_patch.properties.expected_revision.description).toBeTruthy();
      expect(changeDraft.config_patch.properties.patches.items.properties.op.description).toBeTruthy();
      expect(changeDraft.config_patch.properties.patches.items.properties.path.description).toContain('[\'ai\', \'locale\']');

      // 6. todo_write
      const todoWrite = builtinTools.get('todo_write')!.inputSchema.properties;
      expect(todoWrite.items.description).toContain('max 100');
      expect(todoWrite.items.items.properties.title.maxLength).toBe(500);
      expect(todoWrite.items.items.properties.title.description).toBeTruthy();
      expect(todoWrite.items.items.properties.detail.maxLength).toBe(4000);
      expect(todoWrite.items.items.properties.detail.description).toBeTruthy();
      expect(todoWrite.items.items.properties.status.description).toBeTruthy();

      // 7. read_file / edit_file / list_dir / grep
      const readFile = builtinTools.get('read_file')!.inputSchema.properties;
      expect(readFile.offset.minimum).toBe(0);
      expect(readFile.limit.minimum).toBe(1);
      expect(readFile.limit.maximum).toBe(2000);
      const listDir = builtinTools.get('list_dir')!.inputSchema.properties;
      expect(listDir.path.description).toContain('.');
      const grep = builtinTools.get('grep')!.inputSchema.properties;
      expect(grep.ignore_case.description).toBeTruthy();
      expect(grep.path.description).toMatch(/workspace root/i);
      expect(grep.include.description).toContain('*.ts');
      expect(grep.limit.minimum).toBe(1);

      // 8. web_fetch & web_search
      const webFetch = builtinTools.get('web_fetch')!.inputSchema.properties;
      expect(webFetch.max_length.minimum).toBe(1);
      expect(webFetch.max_length.maximum).toBe(200000);
      expect(webFetch.max_length.description).toContain('20480');
      const webSearch = builtinTools.get('web_search')!.inputSchema.properties;
      expect(webSearch.limit.minimum).toBe(1);
      expect(webSearch.limit.maximum).toBe(20);
      expect(webSearch.allowed_domains.description).toBeTruthy();
      expect(webSearch.blocked_domains.description).toBeTruthy();

      // 9. bash
      const bash = builtinTools.get('bash')!.inputSchema.properties;
      expect(bash.timeout.minimum).toBe(1);
      expect(bash.timeout.description).toContain('30000');

      // 10. knowledge_search
      const knowledge = builtinTools.get('knowledge_search')!.inputSchema.properties;
      expect(knowledge.limit.description).toContain('default 5');

      // 11. get_local_assets
      const localAssets = builtinTools.get('get_local_assets')!.inputSchema.properties;
      expect(localAssets.asset_id.description).toContain('asset ID');

      // 12. rule_draft
      const ruleDraft = builtinTools.get('rule_draft')!.inputSchema.properties;
      expect(ruleDraft.ladder.items.properties.action.description).toBeTruthy();
      expect(ruleDraft.ladder.items.properties.duration_sec.description).toContain('mute');

      // 13. inspect_conversation_reference
      const refTool = builtinTools.get('inspect_conversation_reference')!.inputSchema.properties;
      expect(refTool.depth.minimum).toBe(0);
      expect(refTool.depth.maximum).toBe(2);
      expect(refTool.depth.description).toContain('default 1');
    });
  });

  describe('Pillar 2 — minimal mode tool description trimming', () => {
    const verboseNames = [
      'change_draft',
      'knowledge_search',
      'rule_draft',
      'set_self_profile',
      'memory_upsert',
      'session_event_create',
      'announcement_draft',
      'get_local_assets',
      'ask_user',
      'grep',
      'upload_image',
    ] as const;

    it('reduces total description chars by >30% on the 11 verbose built-in tools in minimal mode', () => {
      const subset = toAgentTools(
        new Map(verboseNames.map((name) => [name, builtinTools.get(name)!])),
      );
      for (const tool of subset) {
        expect(tool.minimalDescription, `${tool.name}.minimalDescription`).toBeTruthy();
      }
      const standardLlm = agentToolsToLlmTools(subset, { harnessProfile: 'standard' });
      const guidedLlm = agentToolsToLlmTools(subset, { harnessProfile: 'guided' });
      const minimalLlm = agentToolsToLlmTools(subset, { harnessProfile: 'minimal' });

      const standardChars = standardLlm.reduce((sum, t) => sum + t.description.length, 0);
      const guidedChars = guidedLlm.reduce((sum, t) => sum + t.description.length, 0);
      const minimalChars = minimalLlm.reduce((sum, t) => sum + t.description.length, 0);

      expect(standardChars).toBe(guidedChars);
      const reductionPct = ((standardChars - minimalChars) / standardChars) * 100;
      expect(reductionPct).toBeGreaterThan(30);
    });
  });

  describe('Pillar 3 — minimal mode system prompt static trimming & quantitative reduction', () => {
    it('reduces task system prompt by >35% in minimal mode while keeping security 100% intact', () => {
      const minimal = buildRichSystemPromptParts(createBaseContext({ modelId: 'claude-opus-5-5' }));
      const standard = buildRichSystemPromptParts(createBaseContext({ modelId: 'gpt-4o' }));
      const guided = buildRichSystemPromptParts(createBaseContext({ modelId: 'llama-3.1-8b-instruct' }));

      // Behavioral crutches omitted in minimal
      expect(minimal.stable).not.toContain('# Workflow');
      expect(minimal.stable).not.toContain('# Error Handling');
      expect(minimal.stable).not.toContain('# Editing');
      expect(minimal.stable).not.toContain('# Task Completion');
      expect(minimal.stable).not.toContain('# Code References');
      expect(minimal.stable).not.toContain('# Memory');
      expect(minimal.stable).not.toContain('# Long Context Mode');
      expect(minimal.stable).not.toContain('# Orchestration');

      // Style compressed to reply-language rule only
      expect(minimal.stable).toContain(`# Style\n - ${REPLY_LANGUAGE_RULE}`);
      expect(minimal.stable).not.toContain('No preamble');

      // Security 100% intact in all 3 tiers
      for (const parts of [minimal, standard, guided]) {
        expect(parts.stable).toContain('<critical_rules>');
        expect(parts.stable).toContain('# Security');
        expect(parts.stable).toContain('server-verified sender');
      }

      // Quantitative reduction > 35%
      const reductionVsStandard = ((standard.stable.length - minimal.stable.length) / standard.stable.length) * 100;
      const reductionVsGuided = ((guided.stable.length - minimal.stable.length) / guided.stable.length) * 100;
      expect(reductionVsStandard).toBeGreaterThan(35);
      expect(reductionVsGuided).toBeGreaterThan(35);

      // KV-cache determinism
      const minimalAgain = buildRichSystemPromptParts(createBaseContext({ modelId: 'claude-opus-5-5' }));
      expect(minimalAgain.stable).toBe(minimal.stable);
      expect(minimalAgain.cacheBreakpoint).toBe(minimal.cacheBreakpoint);
    });

    it('emits 1-line deferred pointer in minimal mode only when deferred catalog is active, and keeps Short Context Mode <= 16k', () => {
      const withDeferred = buildRichSystemPromptParts(createBaseContext({
        modelId: 'gpt-5',
        toolSearchDeferredStats: 'github(8), mcp(12)',
        contextWindow: 12_000,
      }));
      expect(withDeferred.stable).toContain('# Tools\n - Use discover/load_tool/load_skill to load deferred capabilities when needed.');
      expect(withDeferred.stable).toContain('# Short Context Mode');

      const withoutDeferred = buildRichSystemPromptParts(createBaseContext({
        modelId: 'gpt-5',
        contextWindow: 200_000,
      }));
      expect(withoutDeferred.stable).not.toContain('# Tools\n - Use discover/load_tool/load_skill');
      expect(withoutDeferred.stable).not.toContain('# Short Context Mode');
    });

    it('trims chat turns in minimal mode while keeping security intact', () => {
      const chatTurn: NonNullable<RichSystemPromptContext['turn']> = {
        origin: { kind: 'im', platform: 'sandbox', endpoint: 'bot', scope: 'group', sceneId: 'scene' },
        principal: { subjectId: 'user-1', roles: ['user'] },
        session: { key: 'chat-session' },
      };
      const minimalChat = buildRichSystemPromptParts(createBaseContext({ modelId: 'claude-sonnet-5-5', turn: chatTurn }));
      const standardChat = buildRichSystemPromptParts(createBaseContext({ modelId: 'gpt-4o', turn: chatTurn }));

      expect(minimalChat.stable).toContain(`# Style\n - ${REPLY_LANGUAGE_RULE}`);
      expect(minimalChat.stable).toContain('<critical_rules>');
      expect(minimalChat.stable).toContain('# Security');
      expect(minimalChat.stable.length).toBeLessThan(standardChat.stable.length);
    });
  });
});
