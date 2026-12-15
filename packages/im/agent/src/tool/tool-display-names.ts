/**
 * Turn-scoped progressive short display names for LLM-facing tools.
 *
 * Canonical tool names in Zhin carry plugin, agent and skill prefixes
 * (e.g. `icqq__agent__icqq__skill__icqq-group-admin__set_mute`). Sending those
 * verbatim bloats prompts and causes models to misspell tool names. This module
 * computes a deterministic, conflict-free bidirectional mapping for one turn:
 *
 * 1. Builtin / meta tool names are reserved first and never shadowed.
 * 2. MCP tools keep `<connection>__<tool>` (dropping `<plugin>__` when unique).
 * 3. Plugin / skill / agent tools disambiguate progressively:
 *    - Level 1: `<leaf>`
 *    - Level 2: `<plugin>__<leaf>`
 *    - Level 3: `<plugin>__<skill-or-agent>__<leaf>`
 *    - Level 4: full `canonicalName` (capped to 64 chars with 8-char hash suffix).
 *
 * History, policies, hooks, registries, and session snapshots remain 100% canonical.
 */
import type { AgentTool } from '@zhin.js/ai';
import { RESERVED_TOOL_NAMES } from '../reserved-tools.js';
import { DEFERRED_META_TOOL_NAMES, type ToolCatalogItem } from '../tool-catalog/types.js';
import type { ToolCapability } from '../plugin-runtime/capability-ingress.js';

/** OpenAI / Anthropic tool-name length ceiling. */
export const TOOL_DISPLAY_NAME_MAX_CHARS = 64;

const ALWAYS_RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...RESERVED_TOOL_NAMES,
  ...DEFERRED_META_TOOL_NAMES,
  'prepare_reply',
]);

export interface ToolDisplayNameDescriptor {
  /** Canonical qualified tool name. */
  readonly canonicalName: string;
  /** Local leaf tool name (defaults to last `__` segment of `canonicalName`). */
  readonly localName?: string;
  /** Owning plugin path or leaf name (e.g. `root/icqq`, `app/icqq`, `icqq`). */
  readonly owner?: string;
  /** MCP server/connection name when this is an MCP tool. */
  readonly mcpServer?: string;
  /** Placement metadata when available from a ToolCapability. */
  readonly placement?: ToolCapability['placement'];
  /** Explicit skill name (overrides placement/canonical parsing). */
  readonly skillName?: string;
  /** Explicit agent name (overrides placement/canonical parsing). */
  readonly agentName?: string;
  /** True for builtin or meta tools (reserved first, keeps canonical name). */
  readonly builtin?: boolean;
  /** Diagnostic/semantic source string (used as fallback when `builtin` is omitted). */
  readonly source?: string;
}

export interface ToolDisplayNameMap {
  /** Canonical name → LLM-facing short display name. */
  toDisplay(canonicalName: string): string;
  /** Display name or canonical name → canonical name (unknown names pass through). */
  toCanonical(displayOrCanonical: string): string;
  /**
   * Plain serializable `canonical → display` map containing entries where
   * `display !== canonical`, or `undefined` when every tool keeps its canonical name.
   */
  readonly record: Readonly<Record<string, string>> | undefined;
}

/**
 * Strip leading `root/` or `app/` owner path segments to the leaf plugin name
 * (e.g. `app/icqq` → `icqq`, `root/social` → `social`, `root` → `root`).
 */
export function ownerLeafName(owner: string | undefined): string | undefined {
  const trimmed = owner?.trim();
  if (!trimmed) return undefined;
  const segments = trimmed.split('/').filter(Boolean);
  return segments.at(-1) ?? trimmed;
}

/** FNV-1a 32-bit hex hash — deterministic 8-char suffix for long or colliding names. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function withHashSuffix(base: string, suffix: string, maxLen = TOOL_DISPLAY_NAME_MAX_CHARS): string {
  const prefixLen = Math.max(1, maxLen - suffix.length - 1);
  return `${base.slice(0, prefixLen)}_${suffix}`;
}

export function capToolDisplayName(
  candidate: string,
  canonicalName: string,
  maxLen = TOOL_DISPLAY_NAME_MAX_CHARS,
): string {
  if (candidate.length <= maxLen) return candidate;
  return withHashSuffix(candidate, shortHash(canonicalName), maxLen);
}

function isBuiltinOrMeta(desc: ToolDisplayNameDescriptor): boolean {
  if (desc.builtin === true) return true;
  if (desc.builtin === false) return false;
  if (ALWAYS_RESERVED_NAMES.has(desc.canonicalName)) return true;
  const src = desc.source?.trim() ?? '';
  return src === 'builtin' || src === 'meta' || src.startsWith('builtin:');
}

function isMcpTool(desc: ToolDisplayNameDescriptor): boolean {
  if (desc.mcpServer) return true;
  const src = desc.source?.trim() ?? '';
  return src === 'mcp' || src.startsWith('mcp:');
}

function parseCanonicalParts(desc: ToolDisplayNameDescriptor): {
  readonly leaf: string;
  readonly pluginLeaf: string | undefined;
  readonly scopeName: string | undefined;
} {
  const segments = desc.canonicalName.split('__').filter(Boolean);
  const leaf = desc.localName?.trim() || segments.at(-1) || desc.canonicalName;

  const ownerLeaf = ownerLeafName(desc.owner);
  let pluginLeaf = ownerLeaf && ownerLeaf !== 'root' && ownerLeaf !== 'app' ? ownerLeaf : undefined;
  if (!pluginLeaf && segments.length >= 2) {
    const first = segments[0]!;
    if (first !== 'skill' && first !== 'agent' && first !== 'root' && first !== 'app') {
      pluginLeaf = first;
    }
  }

  let scopeName = desc.skillName?.trim()
    || (desc.placement && 'skill' in desc.placement ? desc.placement.skill : undefined)
    || desc.agentName?.trim()
    || (desc.placement && 'agent' in desc.placement ? desc.placement.agent : undefined);

  if (!scopeName && segments.length >= 3) {
    // Prefer `__skill__<name>__` over `__agent__<name>__` when both are present.
    const skillIdx = segments.lastIndexOf('skill');
    if (skillIdx >= 0 && skillIdx + 1 < segments.length - 1) {
      scopeName = segments[skillIdx + 1];
    } else {
      const agentIdx = segments.lastIndexOf('agent');
      if (agentIdx >= 0 && agentIdx + 1 < segments.length - 1) {
        scopeName = segments[agentIdx + 1];
      }
    }
  }

  return { leaf, pluginLeaf, scopeName };
}

function mcpPreferredDisplay(desc: ToolDisplayNameDescriptor): string {
  const segments = desc.canonicalName.split('__').filter(Boolean);
  const toolLeaf = desc.localName?.trim() || segments.at(-1) || desc.canonicalName;
  if (desc.mcpServer) {
    const connLeaf = desc.mcpServer.split('__').filter(Boolean).at(-1) ?? desc.mcpServer;
    return capToolDisplayName(`${connLeaf}__${toolLeaf}`, desc.canonicalName);
  }
  if (segments.length >= 3) {
    const conn = segments[segments.length - 2]!;
    return capToolDisplayName(`${conn}__${toolLeaf}`, desc.canonicalName);
  }
  return capToolDisplayName(desc.canonicalName, desc.canonicalName);
}

/**
 * Build a deterministic, turn-scoped bidirectional mapping between canonical tool
 * names and clean short LLM-facing display names.
 */
export function createToolDisplayNameMap(
  tools: readonly ToolDisplayNameDescriptor[],
): ToolDisplayNameMap {
  // Deduplicate & sort by canonicalName so the map is order-independent.
  const byCanonical = new Map<string, ToolDisplayNameDescriptor>();
  for (const tool of tools) {
    if (!tool.canonicalName) continue;
    if (!byCanonical.has(tool.canonicalName)) {
      byCanonical.set(tool.canonicalName, tool);
    }
  }
  const sorted = [...byCanonical.values()].sort((a, b) =>
    (a.canonicalName < b.canonicalName ? -1 : a.canonicalName > b.canonicalName ? 1 : 0),
  );

  const canonicalToDisplay = new Map<string, string>();
  const displayToCanonical = new Map<string, string>();
  const reserved = new Set<string>(ALWAYS_RESERVED_NAMES);
  const usedDisplay = new Set<string>();

  const assign = (canonical: string, display: string): void => {
    canonicalToDisplay.set(canonical, display);
    displayToCanonical.set(display, canonical);
    usedDisplay.add(display);
  };

  const assignUnique = (canonical: string, preferred: string): void => {
    let candidate = capToolDisplayName(preferred, canonical);
    if (!usedDisplay.has(candidate)) {
      assign(canonical, candidate);
      return;
    }
    const baseHash = shortHash(canonical);
    candidate = withHashSuffix(candidate, baseHash);
    for (let i = 1; usedDisplay.has(candidate); i++) {
      candidate = withHashSuffix(preferred, `${baseHash}${i}`);
    }
    assign(canonical, candidate);
  };

  const mcpTools: ToolDisplayNameDescriptor[] = [];
  const pluginTools: ToolDisplayNameDescriptor[] = [];

  // Pass 1: reserve and assign all builtin/meta tools first.
  for (const tool of sorted) {
    if (isBuiltinOrMeta(tool)) {
      const display = capToolDisplayName(tool.canonicalName, tool.canonicalName);
      reserved.add(display);
      assignUnique(tool.canonicalName, display);
    } else if (isMcpTool(tool)) {
      mcpTools.push(tool);
    } else {
      pluginTools.push(tool);
    }
  }

  // Pass 2: MCP tools keep `<conn>__<tool>` when unique and not reserved.
  if (mcpTools.length > 0) {
    const mcpCandidates = mcpTools.map((tool) => ({
      tool,
      preferred: mcpPreferredDisplay(tool),
    }));
    const counts = new Map<string, number>();
    for (const { preferred } of mcpCandidates) {
      counts.set(preferred, (counts.get(preferred) ?? 0) + 1);
    }
    for (const { tool, preferred } of mcpCandidates) {
      if (counts.get(preferred) === 1 && !reserved.has(preferred) && !usedDisplay.has(preferred)) {
        assign(tool.canonicalName, preferred);
      } else {
        assignUnique(tool.canonicalName, tool.canonicalName);
      }
    }
  }

  // Pass 3: plugin / skill / agent tools — progressive Level 1 → Level 2 → Level 3 → Level 4.
  let remaining = pluginTools.map((tool) => ({
    tool,
    parts: parseCanonicalParts(tool),
  }));

  const runLevel = (
    candidateOf: (entry: { readonly tool: ToolDisplayNameDescriptor; readonly parts: ReturnType<typeof parseCanonicalParts> }) => string | undefined,
  ): void => {
    if (remaining.length === 0) return;
    const proposed = remaining.map((entry) => {
      const raw = candidateOf(entry);
      return {
        entry,
        candidate: raw ? capToolDisplayName(raw, entry.tool.canonicalName) : undefined,
      };
    });
    const counts = new Map<string, number>();
    for (const { candidate } of proposed) {
      if (candidate) counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
    }
    const nextRemaining: typeof remaining = [];
    for (const { entry, candidate } of proposed) {
      if (
        candidate
        && counts.get(candidate) === 1
        && !reserved.has(candidate)
        && !usedDisplay.has(candidate)
      ) {
        assign(entry.tool.canonicalName, candidate);
      } else {
        nextRemaining.push(entry);
      }
    }
    remaining = nextRemaining;
  };

  // Level 1: leaf tool name (`set_mute`)
  runLevel(({ parts }) => parts.leaf);
  // Level 2: `<plugin>__<leaf>` (`icqq__set_mute`)
  runLevel(({ parts }) => (parts.pluginLeaf ? `${parts.pluginLeaf}__${parts.leaf}` : undefined));
  // Level 3: `<plugin>__<skill-or-agent>__<leaf>` (or `<skill-or-agent>__<leaf>` for root owner)
  runLevel(({ parts }) => {
    if (!parts.scopeName) return undefined;
    return parts.pluginLeaf
      ? `${parts.pluginLeaf}__${parts.scopeName}__${parts.leaf}`
      : `${parts.scopeName}__${parts.leaf}`;
  });
  // Level 4: full canonical name (capped to 64 chars with 8-char hash if needed)
  for (const { tool } of remaining) {
    assignUnique(tool.canonicalName, tool.canonicalName);
  }

  const diffEntries: [string, string][] = [];
  for (const [canonical, display] of canonicalToDisplay) {
    if (display !== canonical) diffEntries.push([canonical, display]);
  }
  const record: Readonly<Record<string, string>> | undefined = diffEntries.length > 0
    ? Object.freeze(Object.fromEntries(diffEntries))
    : undefined;

  return Object.freeze({
    toDisplay: (canonicalName: string) => canonicalToDisplay.get(canonicalName) ?? canonicalName,
    toCanonical: (displayOrCanonical: string) => {
      const mapped = displayToCanonical.get(displayOrCanonical);
      if (mapped !== undefined) return mapped;
      return displayOrCanonical;
    },
    record,
  });
}

export function toolDisplayDescriptorFromCapability(tool: ToolCapability): ToolDisplayNameDescriptor {
  return {
    canonicalName: tool.name,
    owner: String(tool.owner),
    mcpServer: tool.mcpServer,
    placement: tool.placement,
    source: tool.source,
  };
}

export function toolDisplayDescriptorFromCatalogItem(item: ToolCatalogItem): ToolDisplayNameDescriptor {
  return {
    canonicalName: item.name,
    owner: item.owner,
    mcpServer: item.mcpServer,
    builtin: item.source === 'builtin' || item.source === 'meta',
    source: item.fullTool.source ?? item.source,
  };
}

export function toolDisplayDescriptorFromAgentTool(tool: AgentTool): ToolDisplayNameDescriptor {
  return {
    canonicalName: tool.name,
    source: tool.source,
  };
}
