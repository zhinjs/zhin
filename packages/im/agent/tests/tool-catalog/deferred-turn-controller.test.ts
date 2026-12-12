import { describe, expect, it } from 'vitest';
import type { AgentTool } from '@zhin.js/ai';
import { createDeferredTurnController } from '../../src/tool-catalog/deferred-turn-controller.js';

function deferredTool(name: string): AgentTool {
  return {
    name,
    description: `${name} description`,
    parameters: { type: 'object', properties: {} },
    execute: async () => `${name}-ok`,
  } as AgentTool;
}

describe('DeferredTurnController', () => {
  it('owns load state per turn without a Message identity', async () => {
    const bash = deferredTool('bash');
    const persistedA: string[][] = [];
    const persistedB: string[][] = [];
    const create = (persisted: string[][]) => createDeferredTurnController({
      sessionId: 'same-session',
      platform: 'sandbox',
      catalog: [{
        name: 'bash',
        brief: 'shell',
        fullTool: bash,
        source: 'builtin',
        deferDefault: true,
      }],
      skillRegistry: null,
      snapshot: { loadedTools: {}, loadedSkills: [] },
      maxLoadedPerSession: 12,
      discoverTopK: 5,
      persistSnapshot: async (snapshot) => {
        persisted.push(Object.keys(snapshot.loadedTools));
      },
      skillInstructions: { read: async (name) => ({ status: 'missing', name }) },
    });
    const turnA = create(persistedA);
    const turnB = create(persistedB);

    const loadTool = turnA.tools.find(tool => tool.name === 'load_tool');
    expect(loadTool).toBeDefined();
    await loadTool!.execute({ name: 'bash' });

    expect(turnA.loadedToolNames()).toEqual(['bash']);
    expect(turnB.loadedToolNames()).toEqual([]);
    expect(persistedA).toEqual([['bash']]);
    expect(persistedB).toEqual([]);
  });

  it('use_capability searches and loads tools and skills in one step with snapshot persistence', async () => {
    const bash: AgentTool = {
      name: 'bash',
      description: 'run shell command',
      parameters: { type: 'object', properties: {} },
      execute: async () => 'bash-ok',
    };
    const skillTool = deferredTool('deploy_push');
    const persisted: import('@zhin.js/ai').DeferredToolSessionSnapshot[] = [];
    const controller = createDeferredTurnController({
      sessionId: 'one-step',
      platform: 'sandbox',
      catalog: [
        { name: 'bash', brief: 'run shell command', fullTool: bash, source: 'builtin', deferDefault: true },
        { name: 'deploy_push', brief: 'push release', fullTool: skillTool, source: 'skill', deferDefault: true },
      ],
      skillRegistry: {
        getByName: (name: string) => name === 'deploy' ? { name: 'deploy', description: 'Deploy flow', tools: [skillTool] } : undefined,
        list: () => [{ name: 'deploy', description: 'Deploy flow', tools: [skillTool] }],
      } as never,
      snapshot: { loadedTools: {}, loadedSkills: [] },
      maxLoadedPerSession: 12,
      discoverTopK: 5,
      persistSnapshot: async (snapshot) => { persisted.push(snapshot); },
      skillInstructions: {
        read: async (name) => name === 'deploy'
          ? { status: 'ok', name, instructions: 'Run deploy steps carefully.' }
          : { status: 'missing', name },
      },
    });

    const useCapability = controller.tools.find(tool => tool.name === 'use_capability');
    expect(useCapability).toBeDefined();
    const out = String(await useCapability!.execute({ query: 'shell', ids: ['deploy'] }));
    expect(out).toContain('Run deploy steps carefully.');
    expect(out).toContain('Unlocked tools: deploy_push');
    expect(out).toContain('Loaded: bash');
    expect(out).toContain('__zhin_tools_mutated__');
    expect(controller.loadedToolNames()).toEqual(['deploy_push', 'bash']);
    expect(persisted.at(-1)?.loadedSkills).toEqual(['deploy']);
  });
});
