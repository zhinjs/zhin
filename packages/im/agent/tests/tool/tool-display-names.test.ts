import { describe, expect, it } from 'vitest';
import { childPluginId, rootPluginId } from '@zhin.js/kernel';
import type { AgentDescriptor } from '../../src/feature/agent/index.js';
import type { SkillDescriptor } from '@zhin.js/skill';
import type { DeferredToolSessionSnapshot } from '@zhin.js/ai';
import {
  createToolDisplayNameMap,
  TOOL_DISPLAY_NAME_MAX_CHARS,
} from '../../src/tool/tool-display-names.js';
import { createDeferredCapabilityPlan } from '../../src/plugin-runtime/deferred-capability-plan.js';
import { createScheduleCapabilityPlan } from '../../src/plugin-runtime/schedule-capability-plan.js';
import { agentPromptName, buildCapabilityContext } from '../../src/plugin-runtime/turn-engine-helpers.js';
import type { AgentCapabilities, ToolCapability } from '../../src/plugin-runtime/capability-ingress.js';

const root = rootPluginId();
const icqq = childPluginId(root, 'icqq');
const weatherPlugin = childPluginId(root, 'weather');
const api60s = childPluginId(root, '60s');

function makeTool(
  name: string,
  owner = root,
  overrides: Partial<ToolCapability> = {},
): ToolCapability {
  return {
    owner,
    name,
    qualifiedName: name,
    description: `${name} tool`,
    inputSchema: { type: 'object', properties: {} },
    requiresApproval: 'never',
    source: `/plugins/${String(owner)}/tools/${name}.ts`,
    execute: async () => 'ok',
    ...overrides,
  } as ToolCapability;
}

function makeAgent(name: string, qualifiedName: string, description = `${name} specialist`): AgentDescriptor {
  return {
    $feature: 'zhin.agent/1',
    owner: root,
    name,
    qualifiedName,
    displayName: name,
    description,
    instructions: `${qualifiedName} instructions`,
    source: `/agents/${name}/agent.json`,
  } as AgentDescriptor;
}

describe('createToolDisplayNameMap', () => {
  it('uses Level 1 leaf names for unique plugin/skill/agent tools and maps bidirectionally', () => {
    const mute = 'icqq__agent__icqq__skill__icqq-group-admin__set_mute';
    const map = createToolDisplayNameMap([
      { canonicalName: 'bash', builtin: true },
      { canonicalName: 'discover', builtin: true },
      { canonicalName: mute, owner: 'app/icqq', placement: { kind: 'agent-skill', agent: 'icqq', skill: 'icqq-group-admin' } },
    ]);
    expect(map.toDisplay(mute)).toBe('set_mute');
    expect(map.toCanonical('set_mute')).toBe(mute);
    expect(map.toCanonical(mute)).toBe(mute);
    expect(map.record).toEqual({ [mute]: 'set_mute' });
  });

  it('disambiguates progressively across Level 2 (<plugin>__<leaf>), Level 3 (<plugin>__<skill>__<leaf>), and Level 4 (capped ≤64)', () => {
    const w1 = '60s__skill__60s-life__weather';
    const w2 = 'weather__weather';
    const l1 = 'icqq__skill__admin__list';
    const l2 = 'icqq__skill__member__list';
    const deep1 = `verylongpluginname__agent__alpha_agent_name__skill__shared_ops_skill__execute_long_operation`;
    const deep2 = `verylongpluginname__agent__beta_agent_name__skill__shared_ops_skill__execute_long_operation`;

    const map = createToolDisplayNameMap([
      { canonicalName: w1, owner: 'root/60s', placement: { kind: 'skill', skill: '60s-life' } },
      { canonicalName: w2, owner: 'root/weather' },
      { canonicalName: l1, owner: 'app/icqq', placement: { kind: 'skill', skill: 'admin' } },
      { canonicalName: l2, owner: 'app/icqq', placement: { kind: 'skill', skill: 'member' } },
      { canonicalName: deep1, owner: 'app/verylongpluginname', placement: { kind: 'agent-skill', agent: 'alpha_agent_name', skill: 'shared_ops_skill' } },
      { canonicalName: deep2, owner: 'app/verylongpluginname', placement: { kind: 'agent-skill', agent: 'beta_agent_name', skill: 'shared_ops_skill' } },
    ]);

    // Level 2
    expect(map.toDisplay(w1)).toBe('60s__weather');
    expect(map.toDisplay(w2)).toBe('weather__weather');
    // Level 3
    expect(map.toDisplay(l1)).toBe('icqq__admin__list');
    expect(map.toDisplay(l2)).toBe('icqq__member__list');
    // Level 4 capped to 64 chars with 8-char hash suffix
    const d1 = map.toDisplay(deep1);
    const d2 = map.toDisplay(deep2);
    expect(d1.length).toBeLessThanOrEqual(TOOL_DISPLAY_NAME_MAX_CHARS);
    expect(d2.length).toBeLessThanOrEqual(TOOL_DISPLAY_NAME_MAX_CHARS);
    expect(d1).not.toBe(d2);
    expect(d1).toMatch(/_[0-9a-f]{8}$/);
    expect(d2).toMatch(/_[0-9a-f]{8}$/);
    expect(map.toCanonical(d1)).toBe(deep1);
    expect(map.toCanonical(d2)).toBe(deep2);
  });

  it('reserves builtin and meta tool names so plugin tools never shadow them', () => {
    const map = createToolDisplayNameMap([
      { canonicalName: 'evil__bash', owner: 'app/evil' },
      { canonicalName: 'evil__load_tool', owner: 'app/evil' },
      { canonicalName: 'evil__prepare_reply', owner: 'app/evil' },
    ]);
    expect(map.toDisplay('evil__bash')).toBe('evil__bash');
    expect(map.toDisplay('evil__load_tool')).toBe('evil__load_tool');
    expect(map.toDisplay('evil__prepare_reply')).toBe('evil__prepare_reply');
  });

  it('keeps <conn>__<tool> for MCP tools and drops <plugin>__ prefix when unique', () => {
    const map = createToolDisplayNameMap([
      { canonicalName: 'myplugin__github__create_issue', owner: 'app/myplugin', mcpServer: 'myplugin__github' },
      { canonicalName: 'p1__fs__read_file', owner: 'app/p1', mcpServer: 'p1__fs' },
      { canonicalName: 'p2__fs__read_file', owner: 'app/p2', mcpServer: 'p2__fs' },
    ]);
    expect(map.toDisplay('myplugin__github__create_issue')).toBe('github__create_issue');
    expect(map.toCanonical('github__create_issue')).toBe('myplugin__github__create_issue');
    // Colliding MCP tools keep full canonical names
    expect(map.toDisplay('p1__fs__read_file')).toBe('p1__fs__read_file');
    expect(map.toDisplay('p2__fs__read_file')).toBe('p2__fs__read_file');
  });

  it('is deterministic regardless of input order', () => {
    const items = [
      { canonicalName: 'a__skill__s1__run', owner: 'app/a' },
      { canonicalName: 'b__skill__s2__run', owner: 'app/b' },
      { canonicalName: 'c__unique_op', owner: 'app/c' },
    ];
    expect(createToolDisplayNameMap(items).record).toEqual(
      createToolDisplayNameMap([...items].reverse()).record,
    );
  });
});

describe('deferred capability plan short tool names', () => {
  it('displays short names in discover/load_tool/use_capability/load_skill and persists canonical names', async () => {
    const muteCanonical = 'icqq__agent__icqq__skill__icqq-group-admin__set_mute';
    const kickCanonical = 'icqq__agent__icqq__skill__icqq-group-admin__kick_member';
    const skill: SkillDescriptor = {
      $feature: 'zhin.skill/1',
      owner: icqq,
      name: 'icqq-group-admin',
      qualifiedName: 'icqq__icqq-group-admin',
      description: 'Manage QQ group members.',
      instructions: 'Use set_mute and kick_member carefully.',
      toolNames: ['set_mute', 'kick_member'],
      source: '/plugins/icqq/skills/icqq-group-admin/SKILL.md',
    };
    const tools: ToolCapability[] = [
      makeTool(muteCanonical, icqq, {
        description: 'Mute a group member',
        placement: { kind: 'skill', skill: 'icqq-group-admin' },
      }),
      makeTool(kickCanonical, icqq, {
        description: 'Kick a group member',
        hidden: true,
        placement: { kind: 'skill', skill: 'icqq-group-admin' },
      }),
    ];
    let persisted: DeferredToolSessionSnapshot = { loadedTools: {}, loadedSkills: [] };
    const capabilities: AgentCapabilities = {
      generation: 1,
      owner: root,
      tools,
      skills: [skill],
      agents: [],
      mcp: [],
      promptSections: [],
    };
    const plan = createDeferredCapabilityPlan({
      capabilities,
      sessionSnapshot: persisted,
      config: { deferredTools: { alwaysLoadedMode: 'replace', alwaysLoadedTools: ['discover', 'load_tool', 'load_skill', 'use_capability'] } },
      persistSnapshot: async (next) => { persisted = next; },
    });

    expect(plan.toolDisplayNames).toEqual({
      [muteCanonical]: 'set_mute',
      [kickCanonical]: 'kick_member',
    });

    const invoke = (name: string, args: unknown) => {
      const cap = plan.capabilities.find((t) => t.name === name)!;
      return cap.execute<unknown, string>(args, { signal: new AbortController().signal } as never);
    };

    // load_tool accepts short displayName and persists canonical
    const loadShort = await invoke('load_tool', { name: 'set_mute' });
    expect(loadShort).toContain('Loaded tool "set_mute"');
    expect(Object.keys(persisted.loadedTools)).toEqual([muteCanonical]);

    // load_tool also accepts canonical name
    const loadCanonical = await invoke('load_tool', { name: muteCanonical });
    expect(loadCanonical).toContain('Loaded tool "set_mute"');

    // discover displays short name
    const discovered = await invoke('discover', { query: 'mute', kind: 'tool' });
    expect(discovered).toContain('[tool] set_mute:');
    expect(discovered).not.toContain(muteCanonical);

    // load_skill displays short names in Unlocked tools and persists canonical
    const skillResult = await invoke('load_skill', { name: 'icqq__icqq-group-admin' });
    expect(skillResult).toContain('Unlocked tools: set_mute, kick_member');
    expect(skillResult).not.toContain(kickCanonical);
    expect(persisted.loadedTools).toHaveProperty(kickCanonical);
    expect(plan.controller.modelOutputBlocks('load_skill', { name: 'icqq__icqq-group-admin' }, skillResult)).toBeDefined();

    // use_capability accepts short displayName and displays short name
    const used = await invoke('use_capability', { ids: ['set_mute'], kind: 'tool' });
    expect(used).toContain('Ready: set_mute.');
    expect(used).not.toContain(muteCanonical);
  });
});

describe('schedule capability plan short tool names', () => {
  it('accepts unique short names alongside qualifiedName and rejects ambiguous collisions', () => {
    const uniqueWeather = makeTool('60s__skill__60s-life__weather', api60s);
    const plan1 = createScheduleCapabilityPlan({
      prompt: 'daily weather',
      executionPlan: { prompt: 'daily weather', tools: ['weather'] },
      tools: [uniqueWeather],
      skills: [],
    });
    expect(plan1.resolvedTools.map((t) => t.name)).toEqual([uniqueWeather.name]);
    expect(plan1.missingTools).toEqual([]);

    // Collision: two plugins expose `weather`
    const otherWeather = makeTool('weather__weather', weatherPlugin);
    const ambiguous = createScheduleCapabilityPlan({
      prompt: 'daily weather',
      executionPlan: { prompt: 'daily weather', tools: ['weather'] },
      tools: [uniqueWeather, otherWeather],
      skills: [],
    });
    expect(ambiguous.resolvedTools).toEqual([]);
    expect(ambiguous.missingTools).toEqual(['weather']);

    // Disambiguated Level 2 name works
    const disambiguated = createScheduleCapabilityPlan({
      prompt: 'daily weather',
      executionPlan: { prompt: 'daily weather', tools: ['60s__weather'] },
      tools: [uniqueWeather, otherWeather],
      skills: [],
    });
    expect(disambiguated.resolvedTools.map((t) => t.name)).toEqual([uniqueWeather.name]);
    expect(disambiguated.missingTools).toEqual([]);
  });
});

describe('specialist agent short prompt names', () => {
  it('uses bare agent.name when unique and falls back to qualifiedName on collision', () => {
    const briefing = makeAgent('briefing', 'app__briefing', 'Daily briefing writer');
    const icqq1 = makeAgent('ops', 'icqq__ops', 'ICQQ ops');
    const qq1 = makeAgent('ops', 'qq__ops', 'QQ ops');
    const all = [briefing, icqq1, qq1];

    expect(agentPromptName(briefing, all)).toBe('briefing');
    expect(agentPromptName(icqq1, all)).toBe('icqq__ops');
    expect(agentPromptName(qq1, all)).toBe('qq__ops');

    const catalogCtx = buildCapabilityContext(all, []);
    expect(catalogCtx.tail).toContain('- briefing: Daily briefing writer');
    expect(catalogCtx.tail).toContain('- icqq__ops: ICQQ ops');
    expect(catalogCtx.tail).toContain('- qq__ops: QQ ops');
    expect(catalogCtx.tail).not.toContain('app__briefing');

    const activeUnique = buildCapabilityContext(all, [], 'app__briefing');
    expect(activeUnique.tail).toContain('## Active specialist: briefing');

    const activeColliding = buildCapabilityContext(all, [], 'icqq__ops');
    expect(activeColliding.tail).toContain('## Active specialist: icqq__ops');
  });
});
