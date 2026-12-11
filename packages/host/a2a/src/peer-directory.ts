/**
 * Unified PeerDirectory for A2A peers (config management, AgentCard discovery &
 * caching, and location-transparent local/remote agent lookup).
 */
import {
  agentOf,
  resolveRemoteAuthorityCeiling,
  type ActorId,
  type AgentCeiling,
  type BudgetAmounts,
  type NameScope,
  type RemoteAuthorityCeiling,
} from '@zhin.js/harness';
import type { AgentCard } from '@a2a-js/sdk';
import type { ResolvedAgentBinding } from '@zhin.js/agent/config';

export const DEFAULT_AGENT_CARD_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_WELL_KNOWN_AGENT_CARD_PATH = '/.well-known/agent.json';
const FALLBACK_WELL_KNOWN_AGENT_CARD_PATH = '/.well-known/agent-card.json';

export interface A2aPeerAuthConfig {
  readonly type?: 'bearer' | 'apiKey' | 'none';
  readonly token?: string;
  readonly headerName?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface A2aPeerConfig {
  readonly id: string;
  readonly url: string;
  readonly rpcUrl?: string;
  readonly auth?: A2aPeerAuthConfig | string;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
  readonly agentCardPath?: string;
  readonly timeoutMs?: number;
  readonly cardCacheTtlMs?: number;
}

export interface RegisteredA2aPeer {
  readonly id: string;
  readonly url: string;
  readonly rpcUrl?: string;
  readonly auth: A2aPeerAuthConfig;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
  readonly agentCardFetchedAt?: number;
  readonly agentCardPath?: string;
  readonly timeoutMs?: number;
  readonly cardCacheTtlMs: number;
}

export type PeerLocation =
  | {
      readonly kind: 'local';
      readonly agentName: string;
      readonly binding?: ResolvedAgentBinding;
    }
  | {
      readonly kind: 'remote';
      readonly peerId: string;
      readonly peer: RegisteredA2aPeer;
      readonly endpointUrl: string;
      readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
    };

export interface PeerDirectoryOptions {
  readonly peers?: readonly A2aPeerConfig[];
  readonly localBindings?: () => readonly ResolvedAgentBinding[];
  readonly isLocalAgent?: (agentName: string) => boolean;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly defaultCardCacheTtlMs?: number;
  /** Default auth headers applied when a peer does not override `auth`. */
  readonly defaultAuth?: A2aPeerAuthConfig | string;
}

export interface DiscoverAgentCardOptions {
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeAuth(auth?: A2aPeerAuthConfig | string): A2aPeerAuthConfig {
  if (!auth) return Object.freeze({ type: 'none' });
  if (typeof auth === 'string') {
    const token = auth.trim();
    return token ? Object.freeze({ type: 'bearer', token }) : Object.freeze({ type: 'none' });
  }
  return Object.freeze({
    ...auth,
    ...(auth.headers ? { headers: Object.freeze({ ...auth.headers }) } : {}),
  });
}

function buildDiscoveryUrls(peer: RegisteredA2aPeer): readonly string[] {
  const rawUrl = trimTrailingSlashes(peer.url);
  if (peer.agentCardPath) {
    const rel = peer.agentCardPath.startsWith('/') ? peer.agentCardPath : `/${peer.agentCardPath}`;
    return [`${stripEndpointSuffix(rawUrl)}${rel}`];
  }
  if (rawUrl.endsWith('/.well-known/agent.json') || rawUrl.endsWith('/.well-known/agent-card.json')) {
    return [rawUrl];
  }
  const base = stripEndpointSuffix(rawUrl);
  return [
    `${base}${DEFAULT_WELL_KNOWN_AGENT_CARD_PATH}`,
    `${base}${FALLBACK_WELL_KNOWN_AGENT_CARD_PATH}`,
  ];
}

function stripEndpointSuffix(url: string): string {
  const trimmed = trimTrailingSlashes(url);
  if (trimmed.endsWith('/.well-known/agent.json')) {
    return trimmed.slice(0, -'/.well-known/agent.json'.length);
  }
  if (trimmed.endsWith('/.well-known/agent-card.json')) {
    return trimmed.slice(0, -'/.well-known/agent-card.json'.length);
  }
  if (trimmed.endsWith('/jsonrpc')) {
    return trimmed.slice(0, -'/jsonrpc'.length);
  }
  if (trimmed.endsWith('/rest')) {
    return trimmed.slice(0, -'/rest'.length);
  }
  return trimmed;
}

function extractJsonRpcUrlFromCard(card: unknown): string | undefined {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return undefined;
  const record = card as Record<string, unknown>;
  if (Array.isArray(record.supportedInterfaces)) {
    for (const entry of record.supportedInterfaces) {
      if (!entry || typeof entry !== 'object') continue;
      const iface = entry as Record<string, unknown>;
      if (iface.protocolBinding === 'JSONRPC' && typeof iface.url === 'string' && iface.url.trim()) {
        return iface.url.trim();
      }
    }
  }
  if (typeof record.url === 'string' && record.url.trim()) {
    const transport = record.preferredTransport;
    if (!transport || transport === 'JSONRPC') {
      return record.url.trim();
    }
  }
  return undefined;
}

function matchesSkill(card: unknown, needle: string): boolean {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return false;
  const skills = (card as { skills?: unknown }).skills;
  if (!Array.isArray(skills)) return false;
  const normalized = needle.trim().toLowerCase();
  return skills.some((item) => {
    if (!item || typeof item !== 'object') return false;
    const skill = item as { id?: unknown; name?: unknown; tags?: unknown };
    if (typeof skill.id === 'string' && skill.id.toLowerCase() === normalized) return true;
    if (typeof skill.name === 'string' && skill.name.toLowerCase() === normalized) return true;
    if (Array.isArray(skill.tags)) {
      return skill.tags.some((tag) => typeof tag === 'string' && tag.toLowerCase() === normalized);
    }
    return false;
  });
}

export class PeerDirectory {
  readonly #peers = new Map<string, RegisteredA2aPeer>();
  readonly #inflightCards = new Map<string, Promise<AgentCard | Readonly<Record<string, unknown>>>>();
  readonly #localBindings?: () => readonly ResolvedAgentBinding[];
  readonly #isLocalAgent?: (agentName: string) => boolean;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #defaultCardCacheTtlMs: number;
  readonly #defaultAuth: A2aPeerAuthConfig;

  constructor(options: PeerDirectoryOptions = {}) {
    this.#localBindings = options.localBindings;
    this.#isLocalAgent = options.isLocalAgent;
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.#defaultCardCacheTtlMs = Math.max(0, options.defaultCardCacheTtlMs ?? DEFAULT_AGENT_CARD_CACHE_TTL_MS);
    this.#defaultAuth = normalizeAuth(options.defaultAuth);
    if (options.peers) {
      this.registerAll(options.peers);
    }
  }

  register(config: A2aPeerConfig): RegisteredA2aPeer {
    const id = config.id.trim();
    if (!id) throw new TypeError('A2A peer id must be a non-empty string');
    const url = config.url.trim();
    if (!url) throw new TypeError(`A2A peer "${id}" url must be a non-empty string`);
    const entry: RegisteredA2aPeer = Object.freeze({
      id,
      url: trimTrailingSlashes(url),
      ...(config.rpcUrl ? { rpcUrl: trimTrailingSlashes(config.rpcUrl) } : {}),
      auth: normalizeAuth(config.auth ?? this.#defaultAuth),
      ...(config.authorityCeiling ? { authorityCeiling: config.authorityCeiling } : {}),
      ...(config.budgetCeiling ? { budgetCeiling: Object.freeze({ ...config.budgetCeiling }) } : {}),
      ...(config.agentCard ? { agentCard: structuredClone(config.agentCard), agentCardFetchedAt: this.#now() } : {}),
      ...(config.agentCardPath ? { agentCardPath: config.agentCardPath } : {}),
      ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
      cardCacheTtlMs: Math.max(0, config.cardCacheTtlMs ?? this.#defaultCardCacheTtlMs),
    });
    this.#peers.set(id, entry);
    this.#inflightCards.delete(id);
    return entry;
  }

  registerAll(peers: readonly A2aPeerConfig[]): readonly RegisteredA2aPeer[] {
    return Object.freeze(peers.map((peer) => this.register(peer)));
  }

  unregister(peerId: string): boolean {
    const key = peerId.trim();
    this.#inflightCards.delete(key);
    return this.#peers.delete(key);
  }

  has(target: ActorId): boolean {
    return this.get(target) !== undefined;
  }

  get(target: ActorId): RegisteredA2aPeer | undefined {
    const direct = this.#peers.get(target);
    if (direct) return direct;
    const base = agentOf(target);
    return base !== target ? this.#peers.get(base) : undefined;
  }

  list(): readonly RegisteredA2aPeer[] {
    return Object.freeze([...this.#peers.values()]);
  }

  /**
   * Resolves the explicit capability ceiling for a remote peer.
   * Never synthesizes `ALL`: omitted ceilings default to least-privilege empty read-only.
   */
  ceilingOf(target: ActorId, fallbackAcceptsFrom?: NameScope): AgentCeiling | undefined {
    const peer = this.get(target);
    if (!peer) return undefined;
    const baseCeiling = resolveRemoteAuthorityCeiling(peer.id, peer.authorityCeiling, fallbackAcceptsFrom);
    if (!peer.budgetCeiling || baseCeiling.defaultBudget) return baseCeiling;
    return Object.freeze({
      ...baseCeiling,
      defaultBudget: Object.freeze({ ...peer.budgetCeiling }),
    });
  }

  resolveAuthHeaders(targetOrPeer: ActorId | RegisteredA2aPeer): Record<string, string> {
    const peer = typeof targetOrPeer === 'string' ? this.get(targetOrPeer) : targetOrPeer;
    if (!peer) return {};
    const headers: Record<string, string> = { ...(peer.auth.headers ?? {}) };
    if (peer.auth.type === 'bearer' && peer.auth.token) {
      headers.authorization = `Bearer ${peer.auth.token}`;
    } else if (peer.auth.type === 'apiKey' && peer.auth.token) {
      headers[peer.auth.headerName || 'x-api-key'] = peer.auth.token;
    } else if (!peer.auth.type && peer.auth.token) {
      headers.authorization = `Bearer ${peer.auth.token}`;
    }
    return headers;
  }

  resolveEndpointUrl(targetOrPeer: ActorId | RegisteredA2aPeer): string | undefined {
    const peer = typeof targetOrPeer === 'string' ? this.get(targetOrPeer) : targetOrPeer;
    if (!peer) return undefined;
    if (peer.rpcUrl) return peer.rpcUrl;
    const fromCard = extractJsonRpcUrlFromCard(peer.agentCard);
    if (fromCard) return fromCard;
    if (peer.url.endsWith('/.well-known/agent.json') || peer.url.endsWith('/.well-known/agent-card.json')) {
      return stripEndpointSuffix(peer.url);
    }
    return peer.url;
  }

  /**
   * Location-transparent lookup across local agent bindings and remote A2A peers.
   * Local bindings take precedence when present.
   */
  resolveLocation(target: ActorId): PeerLocation | undefined {
    const agentName = agentOf(target);
    const localBinding = this.#localBindings?.().find((binding) => binding.name === agentName);
    if (localBinding || this.#isLocalAgent?.(agentName)) {
      return Object.freeze({
        kind: 'local',
        agentName,
        ...(localBinding ? { binding: localBinding } : {}),
      });
    }
    const peer = this.get(target);
    if (!peer) return undefined;
    const endpointUrl = this.resolveEndpointUrl(peer) ?? peer.url;
    return Object.freeze({
      kind: 'remote',
      peerId: peer.id,
      peer,
      endpointUrl,
      ...(peer.agentCard ? { agentCard: peer.agentCard } : {}),
    });
  }

  findBySkill(skillIdOrTag: string): readonly RegisteredA2aPeer[] {
    return Object.freeze(
      [...this.#peers.values()].filter((peer) => matchesSkill(peer.agentCard, skillIdOrTag)),
    );
  }

  invalidateAgentCard(peerId?: string): void {
    if (peerId !== undefined) {
      const peer = this.get(peerId);
      if (peer) {
        const { agentCard: _removed, agentCardFetchedAt: _ts, ...rest } = peer;
        this.#peers.set(peer.id, Object.freeze(rest));
        this.#inflightCards.delete(peer.id);
      }
      return;
    }
    for (const [id, peer] of this.#peers) {
      const { agentCard: _removed, agentCardFetchedAt: _ts, ...rest } = peer;
      this.#peers.set(id, Object.freeze(rest));
    }
    this.#inflightCards.clear();
  }

  async discoverAgentCard(
    target: ActorId,
    options: DiscoverAgentCardOptions = {},
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    const peer = this.get(target);
    if (!peer) {
      throw new Error(`Unknown A2A peer "${target}"`);
    }
    const now = this.#now();
    if (
      !options.forceRefresh
      && peer.agentCard
      && peer.agentCardFetchedAt !== undefined
      && now - peer.agentCardFetchedAt < peer.cardCacheTtlMs
    ) {
      return peer.agentCard;
    }

    const existingInflight = !options.forceRefresh ? this.#inflightCards.get(peer.id) : undefined;
    if (existingInflight) return existingInflight;

    const task = this.#fetchAndCacheAgentCard(peer, options.signal)
      .finally(() => {
        if (this.#inflightCards.get(peer.id) === task) {
          this.#inflightCards.delete(peer.id);
        }
      });
    this.#inflightCards.set(peer.id, task);
    return task;
  }

  async getAgentCard(
    target: ActorId,
    options: DiscoverAgentCardOptions = {},
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    return this.discoverAgentCard(target, options);
  }

  async discoverAll(
    options: DiscoverAgentCardOptions = {},
  ): Promise<ReadonlyMap<string, AgentCard | Readonly<Record<string, unknown>>>> {
    const results = new Map<string, AgentCard | Readonly<Record<string, unknown>>>();
    await Promise.all(
      [...this.#peers.keys()].map(async (id) => {
        const card = await this.discoverAgentCard(id, options);
        results.set(id, card);
      }),
    );
    return results;
  }

  async #fetchAndCacheAgentCard(
    peer: RegisteredA2aPeer,
    signal?: AbortSignal,
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    const urls = buildDiscoveryUrls(peer);
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...this.resolveAuthHeaders(peer),
    };
    let lastStatus = 0;
    let lastError: unknown;
    for (let index = 0; index < urls.length; index += 1) {
      const url = urls[index]!;
      try {
        const response = await this.#fetch(url, {
          method: 'GET',
          headers,
          ...(signal ? { signal } : {}),
        });
        lastStatus = response.status;
        if (response.status === 404 && index < urls.length - 1) {
          continue;
        }
        if (!response.ok) {
          throw new Error(`Failed to fetch AgentCard from ${url}: HTTP ${response.status}`);
        }
        const parsed = (await response.json()) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error(`Invalid AgentCard JSON returned from ${url}`);
        }
        const card = Object.freeze(parsed) as AgentCard | Readonly<Record<string, unknown>>;
        const current = this.#peers.get(peer.id) ?? peer;
        this.#peers.set(
          peer.id,
          Object.freeze({
            ...current,
            agentCard: card,
            agentCardFetchedAt: this.#now(),
          }),
        );
        return card;
      } catch (error) {
        lastError = error;
        if (index < urls.length - 1 && lastStatus === 404) continue;
        throw error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to discover AgentCard for peer "${peer.id}" (HTTP ${lastStatus})`);
  }
}
