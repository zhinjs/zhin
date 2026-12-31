/**
 * ADR 0048 H2 — builds the {@link CollaborationDirectory} for one turn from
 * agent definitions (agents/<name>/agent.json) and the turn's tool catalog.
 *
 * Duplicate agent names: the first descriptor wins; later ones are ignored.
 * Everything returned is frozen.
 */
import type { AgentCollaborationBudget, AgentDescriptor } from '../feature/agent/index.js';
import {
  ALL,
  agentOf,
  intersectScopes,
  only,
  type AgentCeiling,
  type BudgetAmounts,
  type NameScope,
} from '@zhin.js/harness';
import { COLLABORATION_TOOL_NAMES, type CollaborationAgent, type CollaborationDirectory } from './contracts.js';

export interface CollaborationDirectoryInput {
  readonly entry: {
    readonly name: string;
    readonly displayName?: string;
    readonly description?: string;
    readonly instructions?: string;
    readonly toolNames: readonly string[];
    /** When true, the entry agent may also delegate to an isolated ephemeral worker of itself. */
    readonly allowSelfDelegation?: boolean;
  };
  readonly agents: readonly AgentDescriptor[];
  /** Tools the current turn actually has; no agent can exceed this. */
  readonly catalogTools: readonly string[];
}

export type BuildCollaborationDirectoryInput = CollaborationDirectoryInput;

const COLLABORATION_TOOLS: readonly string[] = Object.values(COLLABORATION_TOOL_NAMES);
const SOLO_ENTRY_COLLAB_TOOLS: readonly string[] = [
  COLLABORATION_TOOL_NAMES.delegate,
  COLLABORATION_TOOL_NAMES.followUp,
  COLLABORATION_TOOL_NAMES.cancel,
  COLLABORATION_TOOL_NAMES.boardRead,
  COLLABORATION_TOOL_NAMES.boardWrite,
  COLLABORATION_TOOL_NAMES.escalate,
];
const SELF_WORKER_COLLAB_TOOLS: readonly string[] = [
  COLLABORATION_TOOL_NAMES.boardRead,
  COLLABORATION_TOOL_NAMES.boardWrite,
  COLLABORATION_TOOL_NAMES.escalate,
];
const EGRESS = Object.freeze({ network: true, hosts: ALL });

function normalizeDefaultBudget(raw?: AgentCollaborationBudget): Partial<BudgetAmounts> | undefined {
  if (!raw) return undefined;
  const out: { modelCalls?: number; tokens?: number; wallMs?: number; sideEffects?: number } = {};
  if (typeof raw.modelCalls === 'number' && Number.isInteger(raw.modelCalls) && raw.modelCalls >= 1) {
    out.modelCalls = raw.modelCalls;
  }
  if (typeof raw.tokens === 'number' && Number.isInteger(raw.tokens) && raw.tokens >= 1) {
    out.tokens = raw.tokens;
  }
  if (typeof raw.wallMs === 'number' && Number.isInteger(raw.wallMs) && raw.wallMs >= 1) {
    out.wallMs = raw.wallMs;
  }
  if (typeof raw.sideEffects === 'number' && Number.isInteger(raw.sideEffects) && raw.sideEffects >= 1) {
    out.sideEffects = raw.sideEffects;
  }
  return Object.keys(out).length > 0 ? Object.freeze(out) : undefined;
}

export function createCollaborationDirectory(input: CollaborationDirectoryInput): CollaborationDirectory {
  const entryName = input.entry.name;
  const peerDescriptors: AgentDescriptor[] = [];
  let entryDescriptor: AgentDescriptor | undefined;
  for (const agent of input.agents) {
    if (agent.name === entryName || agent.qualifiedName === entryName) {
      entryDescriptor ??= agent;
    } else {
      peerDescriptors.push(agent);
    }
  }

  const bareCounts = new Map<string, number>();
  for (const agent of peerDescriptors) {
    bareCounts.set(agent.name, (bareCounts.get(agent.name) ?? 0) + 1);
  }
  const shared = new Set<string>();
  for (const [bare, count] of bareCounts) {
    if (count > 1) shared.add(bare);
  }

  const agents = new Map<string, AgentDescriptor>();
  for (const agent of peerDescriptors) {
    const dirName = shared.has(agent.name) && agent.qualifiedName ? agent.qualifiedName : agent.name;
    if (!agents.has(dirName)) {
      agents.set(dirName, agent);
    }
  }

  const entryAliases = new Set<string>([entryName]);
  if (entryDescriptor?.qualifiedName) entryAliases.add(entryDescriptor.qualifiedName);
  const aliasToDirName = new Map<string, string>();
  for (const [dirName, agent] of agents) {
    aliasToDirName.set(dirName, dirName);
    if (agent.qualifiedName) aliasToDirName.set(agent.qualifiedName, dirName);
    if (!shared.has(agent.name)) aliasToDirName.set(agent.name, dirName);
  }

  const resolveContact = (raw: string): string | undefined => {
    if (raw === 'self') return 'self';
    if (entryAliases.has(raw)) return entryName;
    return aliasToDirName.get(raw);
  };

  const catalog = only(input.catalogTools);
  const names = [...agents.keys()];

  const resolved = new Map<string, CollaborationAgent>();
  for (const [dirName, agent] of agents) {
    resolved.set(dirName, agentFor(dirName, agent, catalog, resolveContact, shared.has(agent.name)));
  }

  const entryDisallowed = new Set(entryDescriptor?.disallowedTools ?? []);
  const entryDeclared = entryDescriptor?.toolNames ?? input.entry.toolNames;
  const entryToolsScope = intersectScopes(
    only(entryDeclared.filter((tool) => !entryDisallowed.has(tool))),
    only(input.entry.toolNames),
  );
  const entryToolNames = entryToolsScope.kind === 'only' ? entryToolsScope.names : [];
  const entrySelfAllowed = Boolean(
    input.entry.allowSelfDelegation
    || entryDescriptor?.collaboration?.contacts?.includes('self')
    || entryDescriptor?.collaboration?.contacts?.some((contact) => entryAliases.has(contact)),
  );
  const baseEntryContacts = entryDescriptor?.collaboration?.contacts !== undefined
    ? [...new Set(entryDescriptor.collaboration.contacts.map(resolveContact).filter((name): name is string => Boolean(name)))]
    : names;
  const entryContacts = entrySelfAllowed
    ? [...new Set([...baseEntryContacts, entryName, 'self'])]
    : baseEntryContacts;
  const entryAccepts = entryDescriptor?.collaboration?.acceptsFrom
    ? entryDescriptor.collaboration.acceptsFrom
    : entrySelfAllowed
      ? ['human', ...names, entryName, 'self']
      : ['human', ...names];
  const entryDefaultBudget = normalizeDefaultBudget(entryDescriptor?.collaboration?.budget);
  const entryCollabTools: readonly string[] = names.length > 0
    ? COLLABORATION_TOOLS
    : entrySelfAllowed
      ? SOLO_ENTRY_COLLAB_TOOLS
      : [];
  const entry: CollaborationAgent = Object.freeze({
    name: entryName,
    displayName: input.entry.displayName ?? entryDescriptor?.displayName ?? entryName,
    description: input.entry.description ?? entryDescriptor?.description ?? '',
    instructions: input.entry.instructions ?? entryDescriptor?.instructions ?? '',
    ceiling: Object.freeze({
      agent: entryName,
      tools: only([...entryToolNames, ...entryCollabTools]),
      contacts: only(entryContacts),
      maxTrust: 'master',
      egress: EGRESS,
      acceptsFrom: only(entryAccepts),
      ...(entryDefaultBudget ? { defaultBudget: entryDefaultBudget } : {}),
    } satisfies AgentCeiling),
    ...(entryDescriptor?.model ? { model: entryDescriptor.model } : {}),
    ...(entryDescriptor?.maxIterations !== undefined ? { maxIterations: entryDescriptor.maxIterations } : {}),
    ...(entryDefaultBudget ? { defaultBudget: entryDefaultBudget } : {}),
    ...(entryDescriptor?.qualifiedName ? { qualifiedName: entryDescriptor.qualifiedName } : {}),
  });

  const selfWorker: CollaborationAgent = Object.freeze({
    name: 'self',
    displayName: entry.displayName,
    description: entry.description || 'Isolated ephemeral worker of the current agent',
    instructions: entry.instructions,
    ceiling: Object.freeze({
      agent: 'self',
      tools: only([...entryToolNames, ...SELF_WORKER_COLLAB_TOOLS]),
      contacts: only([]),
      maxTrust: 'master',
      egress: EGRESS,
      acceptsFrom: ALL,
      ...(entryDefaultBudget ? { defaultBudget: entryDefaultBudget } : {}),
    } satisfies AgentCeiling),
    ...(entry.model ? { model: entry.model } : {}),
    ...(entry.maxIterations !== undefined ? { maxIterations: entry.maxIterations } : {}),
    ...(entryDefaultBudget ? { defaultBudget: entryDefaultBudget } : {}),
  });

  const list = Object.freeze([...resolved.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
  return Object.freeze({
    entry,
    get: (name: string) => {
      const base = agentOf(name);
      if (entryAliases.has(base)) return entry;
      if (base === 'self') return resolved.get('self') ?? selfWorker;
      const dirName = aliasToDirName.get(base);
      return dirName ? resolved.get(dirName) : undefined;
    },
    list: () => list,
  });
}

export const buildCollaborationDirectory = createCollaborationDirectory;

function agentFor(
  dirName: string,
  agent: AgentDescriptor,
  catalog: NameScope,
  resolveContact: (raw: string) => string | undefined,
  bareNameShared: boolean,
): CollaborationAgent {
  const disallowed = new Set(agent.disallowedTools ?? []);
  // Without a declared list the agent inherits the whole turn catalog.
  const declared = agent.toolNames ?? (catalog.kind === 'only' ? catalog.names : []);
  const tools = intersectScopes(only(declared.filter((tool) => !disallowed.has(tool))), catalog);
  const rawContacts = [...new Set(
    (agent.collaboration?.contacts ?? [])
      .map(resolveContact)
      .filter((name): name is string => Boolean(name)),
  )];
  const contacts = only(
    rawContacts.includes('self') && !rawContacts.includes(dirName)
      ? [...rawContacts, dirName]
      : rawContacts,
  );
  const toolNames = tools.kind === 'only' ? tools.names : [];
  const hasContact = contacts.kind === 'only' && contacts.names.length > 0;
  const defaultBudget = normalizeDefaultBudget(agent.collaboration?.budget);
  return Object.freeze({
    name: dirName,
    displayName: agent.displayName,
    description: agent.description,
    instructions: agent.instructions,
    ceiling: Object.freeze({
      agent: dirName,
      tools: hasContact ? only([...toolNames, ...COLLABORATION_TOOLS]) : tools,
      contacts,
      maxTrust: 'master',
      egress: EGRESS,
      acceptsFrom: agent.collaboration?.acceptsFrom ? only(agent.collaboration.acceptsFrom) : ALL,
      ...(defaultBudget ? { defaultBudget } : {}),
    } satisfies AgentCeiling),
    model: agent.model,
    maxIterations: agent.maxIterations,
    ...(defaultBudget ? { defaultBudget } : {}),
    ...(agent.qualifiedName ? { qualifiedName: agent.qualifiedName } : {}),
    ...(bareNameShared ? { bareNameShared: true } : {}),
  });
}
