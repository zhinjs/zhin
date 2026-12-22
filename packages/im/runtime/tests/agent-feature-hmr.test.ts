import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { definePlugin, rootPluginId, type RuntimeSnapshot } from '@zhin.js/kernel';
import agentFeature, {
  AgentIndex,
  agentFeatureId,
} from '@zhin.js/agent/feature/agent';
import mcpFeature, {
  McpIndex,
  defineMcp,
  mcpFeatureId,
} from '@zhin.js/agent/feature/mcp';
import skillFeature, {
  SkillIndex,
  skillFeatureId,
} from '@zhin.js/skill';
import toolFeature, {
  ToolIndex,
  defineAgentTool,
  toolFeatureId,
} from '@zhin.js/tool';
import promptSectionFeature, {
  PromptSectionIndex,
  defineAgentPromptSection,
  promptSectionFeatureId,
} from '@zhin.js/agent/feature/prompt-section';
import { RootRuntime, type ModuleRuntime } from '../src/index.js';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('Agent Feature slot HMR', () => {
  it('projects composition-root tools through the candidate generation transaction', async () => {
    const project = await createProject();
    const modules = new FakeModules();
    const pluginSource = join(project, 'plugin.ts');
    const toolProviderSource = join(project, 'packages/tool/index.ts');
    modules.set(pluginSource, { default: definePlugin({ name: 'root' }) });
    modules.set(toolProviderSource, { default: toolFeature });
    modules.set(join(project, 'packages/skill/index.ts'), { default: skillFeature });
    modules.set(join(project, 'packages/agent/index.ts'), { default: agentFeature });
    modules.set(join(project, 'packages/mcp/index.ts'), { default: mcpFeature });
    modules.set(join(project, 'packages/prompt/index.ts'), { default: promptSectionFeature });
    modules.set(join(project, 'prompt-sections/project-rules/index.ts'), { default: projectRules('fixture') });
    modules.set(join(project, 'tools/lookup/index.ts'), { default: lookupTool('fixture') });
    modules.set(join(project, 'mcps/memory/index.ts'), { default: memoryMcp([]) });
    const runtime = new RootRuntime({ config: { configVersion: 2, plugins: {} },
      projectRoot: project,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
      installResources({ addFeature }) {
        addFeature(toolFeatureId, 'host-clock', defineAgentTool({
          description: 'Host clock',
          execute: (_input, context) => `generation:${context.generation}`,
        }));
      },
    });

    const snapshot = await runtime.start();
    await expect(projection(snapshot, toolFeatureId, ToolIndex)
      .execute({ requester: rootPluginId(), name: 'host-clock', input: {}, invocation: toolInvocation(), snapshot })).resolves.toBe('generation:1');

    await runtime.stop();
  });

  it('reloads TS and Markdown slots without reloading providers or Plugin setup', async () => {
    const project = await createProject();
    const modules = new FakeModules();
    const events: string[] = [];
    const pluginSource = join(project, 'plugin.ts');
    const providers = {
      tool: join(project, 'packages/tool/index.ts'),
      skill: join(project, 'packages/skill/index.ts'),
      agent: join(project, 'packages/agent/index.ts'),
      mcp: join(project, 'packages/mcp/index.ts'),
      prompt: join(project, 'packages/prompt/index.ts'),
    };
    const toolSource = join(project, 'tools/lookup/index.ts');
    const mcpSource = join(project, 'mcps/memory/index.ts');
    const agentSystemSource = join(project, 'agents/planner/system.md');
    const promptSource = join(project, 'prompt-sections/project-rules/index.ts');
    let setups = 0;
    modules.set(pluginSource, {
      default: definePlugin({ name: 'root', setup() { setups += 1; } }),
    });
    modules.set(providers.tool, { default: toolFeature });
    modules.set(providers.skill, { default: skillFeature });
    modules.set(providers.agent, { default: agentFeature });
    modules.set(providers.mcp, { default: mcpFeature });
    modules.set(providers.prompt, { default: promptSectionFeature });
    modules.set(toolSource, { default: lookupTool('v1') });
    modules.set(mcpSource, { default: memoryMcp(events) });
    modules.set(promptSource, { default: projectRules('v1') });
    const runtime = new RootRuntime({ config: { configVersion: 2, plugins: {} },
      projectRoot: project,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
    });
    const first = await runtime.start();
    const firstMcp = first.projections.get(mcpFeatureId);

    await expect(executeTool(first)).resolves.toBe('v1:value:1');
    expect(readSkill(first)).toBe('Research v1');
    expect(readAgent(first)).toBe('Planner v1');
    expect(readPrompt(first)).toBe('Project rules v1');
    await expect(callMcp(first)).resolves.toEqual({ value: 'x' });
    await expect(projection(first, mcpFeatureId, McpIndex).callTool(rootPluginId(), 'memory', 'illegal-project', {})).rejects.toThrow(/project/);
    expect(setups).toBe(1);

    const hmr = runtime.createHmrCoordinator({
      onRestartRequired: () => undefined,
      onError: (error) => { throw error; },
    });
    modules.set(toolSource, { default: lookupTool('v2') });
    await hmr.enqueue(toolSource);
    const second = runtime.snapshot;

    await expect(executeTool(second)).resolves.toBe('v2:value:2');
    expect(readAgent(second)).toBe('Planner v1');
    expect(readPrompt(second)).toBe('Project rules v1');
    expect(second.projections.get(mcpFeatureId)).toBe(firstMcp);
    await expect(projection(second, mcpFeatureId, McpIndex).callTool(rootPluginId(), 'memory', 'illegal-project', {})).rejects.toThrow(/project/);
    expect(modules.loadCount(toolSource)).toBe(2);
    expect(modules.loadCount(mcpSource)).toBe(1);
    expect(setups).toBe(1);

    await writeFile(agentSystemSource, '# Planner v2\n\nUse the new plan.\n');
    await hmr.enqueue(agentSystemSource);
    const third = runtime.snapshot;

    expect(readAgent(third)).toBe('Planner v2');
    expect(readPrompt(third)).toBe('Project rules v1');
    await expect(executeTool(third)).resolves.toBe('v2:value:3');
    expect(third.projections.get(toolFeatureId)).not.toBe(second.projections.get(toolFeatureId));
    expect(third.projections.get(mcpFeatureId)).toBe(firstMcp);
    for (const provider of Object.values(providers)) {
      expect(modules.loadCount(provider)).toBe(1);
    }

    modules.set(promptSource, { default: projectRules('v2') });
    await hmr.enqueue(promptSource);
    const fourth = runtime.snapshot;
    expect(readPrompt(first)).toBe('Project rules v1');
    expect(readPrompt(fourth)).toBe('Project rules v2');
    expect(setups).toBe(1);

    await runtime.stop();
    expect(events.filter((event) => event === 'start')).toHaveLength(1);
    expect(events.filter((event) => event === 'stop')).toHaveLength(1);
  });
});

function lookupTool(version: string) {
  return defineAgentTool<{ value: string }>({
    description: 'Lookup',
    execute: (input, context) => `${version}:${input.value}:${context.generation}`,
  });
}

function memoryMcp(events: string[]) {
  return defineMcp({
    create: (context) => ({
      start() { events.push('start'); },
      stop() { events.push('stop'); },
      listTools: () => [{ name: 'search' }],
      callTool: (name, input) => name === 'illegal-project'
        ? (context as unknown as { project(feature: unknown): unknown }).project(toolFeatureId)
        : input,
    }),
  });
}

function projectRules(version: string) {
  return defineAgentPromptSection({
    title: `Project rules ${version}`,
    content: `Prompt rules ${version}`,
  });
}

function projection<T>(
  snapshot: RuntimeSnapshot,
  id: Parameters<RuntimeSnapshot['projections']['get']>[0],
  constructor: { readonly prototype: T },
): T {
  const value = snapshot.projections.get(id);
  if (!value || typeof value !== 'object'
    || !Object.prototype.isPrototypeOf.call(constructor.prototype, value)) {
    throw new Error(`Missing projection: ${id}`);
  }
  return value as T;
}

function executeTool(snapshot: RuntimeSnapshot): Promise<unknown> {
  return projection(snapshot, toolFeatureId, ToolIndex)
    .execute({ requester: rootPluginId(), name: 'lookup', input: { value: 'value' }, invocation: toolInvocation(), snapshot });
}

function toolInvocation() {
  return {
    signal: new AbortController().signal,
    traceId: 'trace',
    turnId: 'turn',
    sessionKey: 'session',
    origin: { kind: 'internal', source: 'runtime-test' },
    principal: { subjectId: 'user', roles: ['user'] },
    policy: {
      permissions: ['user'],
      unattended: false,
      network: { enabled: false },
    },
  } as const;
}

function readSkill(snapshot: RuntimeSnapshot): string | undefined {
  return projection(snapshot, skillFeatureId, SkillIndex)
    .get(rootPluginId(), 'research')?.description;
}

function readAgent(snapshot: RuntimeSnapshot): string | undefined {
  const instructions = projection(snapshot, agentFeatureId, AgentIndex)
    .get(rootPluginId(), 'planner')?.instructions;
  return instructions?.match(/^# (Planner v\d+)$/mu)?.[1];
}

function readPrompt(snapshot: RuntimeSnapshot): string | undefined {
  return projection(snapshot, promptSectionFeatureId, PromptSectionIndex)
    .visible(rootPluginId(), 'interactive')[0]?.title;
}

function callMcp(snapshot: RuntimeSnapshot): Promise<unknown> {
  return projection(snapshot, mcpFeatureId, McpIndex)
    .callTool(rootPluginId(), 'memory', 'search', { value: 'x' });
}

class FakeModules implements ModuleRuntime {
  readonly #modules = new Map<string, unknown>();
  readonly #loads = new Map<string, number>();
  set(source: string, value: unknown): void { this.#modules.set(source, value); }
  async load<T>(source: string): Promise<T> {
    if (!this.#modules.has(source)) throw new Error(`Missing fake module: ${source}`);
    this.#loads.set(source, (this.#loads.get(source) ?? 0) + 1);
    return this.#modules.get(source) as T;
  }
  loadCount(source: string): number { return this.#loads.get(source) ?? 0; }
  affectedSources(source: string): readonly string[] { return [source]; }
  invalidate(): void {}
  async close(): Promise<void> {}
}

async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zhin-runtime-agent-features-'));
  temporary.push(root);
  const features = ['tool', 'skill', 'agent', 'mcp', 'prompt'];
  await writeJson(join(root, 'package.json'), {
    name: '@test/root',
    dependencies: Object.fromEntries(features.map((name) => [`@test/${name}`, 'workspace:*'])),
    zhin: {
      protocol: 1,
      type: 'plugin',
      entry: './plugin.ts',
      features: features.map((name) => ({ package: `@test/${name}`, api: '^1.0.0' })),
    },
  });
  for (const name of features) await featurePackage(root, name);
  for (const file of [
    'plugin.ts',
    ...features.map((name) => `packages/${name}/index.ts`),
    'tools/lookup/index.ts',
    'mcps/memory/index.ts',
    'prompt-sections/project-rules/index.ts',
  ]) await touch(join(root, file));
  await touch(join(root, 'skills/research/SKILL.md'), '# Research v1\n\nResearch carefully.\n');
  await writeJson(join(root, 'agents/planner/agent.json'), {
    name: 'Planner',
    version: '1.0.0',
    description: 'Planner v1',
    trigger_rules: { file_patterns: [], keywords: ['plan'] },
    entry_points: ['system.md', 'boundaries.md', 'conventions.md'],
  });
  await touch(join(root, 'agents/planner/system.md'), '# Planner v1\n\nPlan carefully.\n');
  await touch(join(root, 'agents/planner/boundaries.md'), '# Boundaries\n\nStay in scope.\n');
  await touch(join(root, 'agents/planner/conventions.md'), '# Conventions\n\nFollow AGENTS.md.\n');
  return realpath(root);
}

async function featurePackage(root: string, name: string): Promise<void> {
  await writeJson(join(root, `packages/${name}/package.json`), {
    name: `@test/${name}`,
    zhin: {
      protocol: 1,
      type: 'feature',
      entry: './index.ts',
      featureApi: '1.0.0',
    },
  });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function touch(path: string, content = ''): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}
