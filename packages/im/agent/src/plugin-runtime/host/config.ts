import type {
  AIService,
  McpServerEntry,
} from '../../index.js';
import { validateVenueDefinitions, type VenueDefinition } from '@zhin.js/core';
import { existsSync, realpathSync } from 'node:fs';
import { parseMcpToolPermit } from '../mcp-tool-permit.js';
import { isAbsolute, relative, resolve } from 'node:path';
import {
  type ConfigDocumentPort,
  type RuntimeConfigDocument,
} from '@zhin.js/plugin-runtime';
import {
  expandOrthogonalAiConfig,
  isOrthogonalAiConfig,
} from '../../config/orthogonal-config.js';

const ORTHOGONAL_RUNTIME_STRIP_KEYS = new Set([
  'providers',
  'models',
  'persona',
  'triggers',
  'security',
  'mcp',
  'imPeers',
  'a2a',
  'advanced',
]);

function mergeRecordSections(
  base: unknown,
  override: unknown,
): Record<string, unknown> | undefined {
  const b = base && typeof base === 'object' && !Array.isArray(base) ? (base as Record<string, unknown>) : undefined;
  const o = override && typeof override === 'object' && !Array.isArray(override) ? (override as Record<string, unknown>) : undefined;
  if (!b && !o) return undefined;
  return { ...(b ?? {}), ...(o ?? {}) };
}

function mergePerAgentBindings(
  base: unknown,
  override: unknown,
): Record<string, unknown> | undefined {
  const b = base && typeof base === 'object' && !Array.isArray(base) ? (base as Record<string, unknown>) : undefined;
  const o = override && typeof override === 'object' && !Array.isArray(override) ? (override as Record<string, unknown>) : undefined;
  if (!b && !o) return undefined;
  const out: Record<string, unknown> = { ...(b ?? {}) };
  for (const [name, val] of Object.entries(o ?? {})) {
    const merged = mergeRecordSections(out[name], val);
    out[name] = merged ?? val;
  }
  return out;
}

function expandOrthogonalHostAiSection(rawAi: Record<string, unknown>): AgentHostAIConfig {
  const expanded = expandOrthogonalAiConfig(rawAi as Parameters<typeof expandOrthogonalAiConfig>[0]).ai;
  const passthrough: Record<string, unknown> = {};
  const rawMemory = rawAi.memory;
  const memoryIsOrthogonal = Boolean(
    rawMemory && typeof rawMemory === 'object' && !Array.isArray(rawMemory) && typeof (rawMemory as Record<string, unknown>).mode === 'string',
  );
  for (const [key, value] of Object.entries(rawAi)) {
    if (ORTHOGONAL_RUNTIME_STRIP_KEYS.has(key)) continue;
    if (key === 'memory' && memoryIsOrthogonal) continue;
    passthrough[key] = value;
  }

  const mergedAgent = mergeRecordSections(passthrough.agent, expanded.agent);
  if (mergedAgent) {
    // Model routing in runtime is owned by inference purposes/plan; drop model-shortcut keys so runtime validation passes.
    delete mergedAgent.chatModel;
    delete mergedAgent.visionModel;
  }
  const mergedAgents = mergePerAgentBindings(passthrough.agents, expanded.agents);

  const merged: Record<string, unknown> = {
    ...passthrough,
    ...expanded,
  };
  if (mergedAgent && Object.keys(mergedAgent).length > 0) {
    merged.agent = mergedAgent;
  } else {
    delete merged.agent;
  }
  if (mergedAgents && Object.keys(mergedAgents).length > 0) {
    merged.agents = mergedAgents;
  }
  return merged as AgentHostAIConfig;
}

export type VenueConfig = VenueDefinition;

export interface ExternalPeerConfig {
  readonly platform: string;
  readonly userId: string;
  readonly label?: string;
}

export type AgentHostAIConfig = NonNullable<ConstructorParameters<typeof AIService>[0]> & {
  readonly venues?: readonly VenueDefinition[];
  readonly externalPeers?: readonly ExternalPeerConfig[];
};

type McpServerConfig = NonNullable<AgentHostAIConfig['mcpServers']>[number];

/**
 * The `ai` block of an already environment-expanded host config document (the instance passes
 * the document its EnvStore expanded with `.env` and process variables). No second expansion
 * runs here: it could not see `.env`, and it would re-expand `${…}` text a variable's value holds.
 */
export async function resolveAiConfig(
  config: RuntimeConfigDocument | ConfigDocumentPort,
): Promise<AgentHostAIConfig | undefined> {
  const document = await readConfigDocument(config);
  if (!document || typeof document !== 'object') return undefined;
  const ai = (document as Record<string, unknown>).ai;
  if (!ai || typeof ai !== 'object') return undefined;
  const rawAi = ai as Record<string, unknown>;
  if (Object.hasOwn(rawAi, 'workroom') || Object.hasOwn(rawAi, 'workrooms')) {
    throw new Error(
      'Configuration key "ai.workroom" has been removed in ADR 0048. Declare shared rooms under "ai.venues" and agent collaboration ceilings under "agents/<name>/agent.json" ("collaboration").',
    );
  }
  const expanded = (isOrthogonalAiConfig(rawAi)
    ? expandOrthogonalHostAiSection(rawAi)
    : ai) as AgentHostAIConfig;
  resolveAgentHostVenues(expanded);
  resolveAgentHostExternalPeers(expanded);
  return expanded;
}

export function resolveAgentHostVenues(
  ai: AgentHostAIConfig | undefined,
): readonly VenueDefinition[] {
  const raw = ai?.venues;
  if (raw === undefined || raw === null) return Object.freeze([]);
  validateVenueDefinitions(raw);
  return Object.freeze(
    raw.map((venue) =>
      Object.freeze({
        id: venue.id.trim(),
        ...(venue.label ? { label: venue.label.trim() } : {}),
        conversation: Object.freeze({
          platform: venue.conversation.platform.trim(),
          ...(venue.conversation.sceneType ? { sceneType: venue.conversation.sceneType } : {}),
          sceneId: venue.conversation.sceneId.trim(),
          ...(venue.conversation.threadId ? { threadId: venue.conversation.threadId.trim() } : {}),
        }),
        members: Object.freeze(
          venue.members.map((member) =>
            Object.freeze({
              agent: member.agent.trim(),
              botEndpoint: member.botEndpoint.trim(),
              ...(member.aliases?.length
                ? { aliases: Object.freeze(member.aliases.map((a) => a.trim())) }
                : {}),
            }),
          ),
        ),
        ...(venue.entry ? { entry: venue.entry.trim() } : {}),
        ...(venue.visibility ? { visibility: venue.visibility } : {}),
      }),
    ),
  );
}

export function resolveAgentHostExternalPeers(
  ai: AgentHostAIConfig | undefined,
): readonly ExternalPeerConfig[] {
  const raw = ai?.externalPeers;
  if (raw === undefined || raw === null) return Object.freeze([]);
  if (!Array.isArray(raw)) throw new TypeError('ai.externalPeers must be an array');
  const seen = new Set<string>();
  return Object.freeze(
    raw.map((item, index) => {
      if (!item || typeof item !== 'object') {
        throw new TypeError(`Invalid ai.externalPeers[${index}] declaration`);
      }
      const platform = typeof item.platform === 'string' ? item.platform.trim() : '';
      const userId = typeof item.userId === 'string' ? item.userId.trim() : '';
      if (!platform || !userId) {
        throw new TypeError(`ai.externalPeers[${index}] requires non-empty platform and userId`);
      }
      const key = `${platform}:${userId}`;
      if (seen.has(key)) {
        throw new Error(`ai.externalPeers contains duplicate peer "${key}"`);
      }
      seen.add(key);
      const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : undefined;
      return Object.freeze({
        platform,
        userId,
        ...(label ? { label } : {}),
      });
    }),
  );
}

export function resolveAgentHostMcpServers(
  ai: AgentHostAIConfig,
): readonly McpServerEntry[] {
  const raw = ai.mcpServers;
  if (raw == null) return Object.freeze([]);
  if (!Array.isArray(raw)) throw new TypeError('ai.mcpServers must be an array');
  return Object.freeze(raw.map((item, index) => {
    const entry = toMcpServerEntry(item, index);
    if (!entry) throw new TypeError(`Invalid ai.mcpServers[${index}] declaration`);
    return entry;
  }));
}

/** Resolve an explicitly configured project-local knowledge directory. */
export function resolveAgentHostKnowledgeDirectory(
  ai: AgentHostAIConfig,
  projectRoot: string,
): string | undefined {
  if (ai.knowledge === undefined) return undefined;
  const baseDir = ai.knowledge?.baseDir;
  if (typeof baseDir !== 'string' || !baseDir.trim() || baseDir !== baseDir.trim()) {
    throw new TypeError('ai.knowledge.baseDir must be a non-empty canonical path');
  }
  if (baseDir === '~' || baseDir.startsWith('~/') || baseDir.startsWith('~\\')) {
    throw new TypeError('ai.knowledge.baseDir must stay inside the project root');
  }
  if (isAbsolute(baseDir) || baseDir.split(/[\\/]/u).some((segment) => segment === '.' || segment === '..')) {
    throw new TypeError('ai.knowledge.baseDir must be a canonical project-relative path');
  }
  const root = realpathSync(resolve(projectRoot));
  const configured = resolve(root, baseDir);
  const directory = existsSync(configured) ? realpathSync(configured) : configured;
  const relation = relative(root, directory);
  if (relation === '..' || relation.startsWith('../') || relation.startsWith('..\\')) {
    throw new TypeError('ai.knowledge.baseDir must stay inside the project root');
  }
  return directory;
}

async function readConfigDocument(
  config: RuntimeConfigDocument | ConfigDocumentPort,
): Promise<unknown> {
  if (!isConfigDocumentPort(config)) return config;
  return (await config.read()).document;
}

function isConfigDocumentPort(value: unknown): value is ConfigDocumentPort {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ConfigDocumentPort>;
  return typeof candidate.read === 'function';
}

function toMcpServerEntry(raw: McpServerConfig, index: number): McpServerEntry | undefined {
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return undefined;
  const transport = raw.transport;
  if (transport !== 'stdio' && transport !== 'streamable-http' && transport !== 'sse') return undefined;
  if (transport === 'stdio') {
    if (!raw.command?.trim()) return undefined;
  } else if (!raw.url?.trim()) {
    return undefined;
  }
  const permit = parseMcpToolPermit((raw as { permit?: unknown }).permit, `ai.mcpServers[${index}].permit`);
  return {
    name: raw.name.trim(),
    transport,
    ...(raw.url ? { url: raw.url } : {}),
    ...(raw.command ? { command: raw.command } : {}),
    ...(raw.args ? { args: [...raw.args] } : {}),
    ...(raw.env ? { env: { ...raw.env } } : {}),
    ...(raw.headers ? { headers: { ...raw.headers } } : {}),
    ...(permit ? { permit } : {}),
  };
}
