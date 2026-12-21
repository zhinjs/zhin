import { getLogger } from '@zhin.js/logger';
import {
  AcpClient,
  type AcpPermissionHandler,
  type AcpPromptResult,
  type AcpSessionUpdateEvent,
} from './client.js';
import {
  buildSafeChildEnv,
  type ResolvedAcpAgentConfig,
  type ResolvedAcpConfig,
} from './config.js';
import { resolveSafeCwd } from './path-guard.js';

const logger = getLogger('acp');

export interface AcpSessionSnapshot {
  readonly ref: number;
  readonly sessionId: string;
  readonly agentId: string;
  readonly agentDisplayName: string;
  readonly cwd: string;
  readonly status: 'idle' | 'running';
  readonly pid?: number;
  readonly createdAt: number;
  readonly lastActiveAt: number;
  readonly conversationKey?: string;
}

export interface AcpConversationBinding {
  readonly agentId: string;
  readonly cwd: string;
  readonly sessionId?: string;
}

export interface AcpSendOptions {
  readonly conversationKey: string;
  readonly prompt: string;
  readonly agentId?: string;
  readonly cwd?: string;
  readonly sessionRef?: string;
  readonly newSession?: boolean;
  readonly allowCrossConversation?: boolean;
  readonly signal?: AbortSignal;
  readonly onUpdate?: (event: AcpSessionUpdateEvent) => void;
  readonly onPermission?: AcpPermissionHandler;
}

export interface AcpSendResult extends AcpPromptResult {
  readonly ref: number;
  readonly agentId: string;
  readonly agentDisplayName: string;
  readonly cwd: string;
  readonly reused: boolean;
}

interface ManagedSession {
  readonly ref: number;
  readonly sessionId: string;
  readonly remoteSessionId: string;
  readonly agent: ResolvedAcpAgentConfig;
  readonly cwd: string;
  readonly client: AcpClient;
  readonly createdAt: number;
  lastActiveAt: number;
  conversationKey?: string;
  pendingCount: number;
  status: 'idle' | 'running';
  tail: Promise<void>;
}

/**
 * Generation-owned ACP session pool (ADR 0070).
 *
 * Concurrency & lifecycle guarantees:
 * - Slot reservation (`#pendingSpawns`) prevents `maxSessions` TOCTOU races.
 * - Concurrent reusable spawns for the same `(conversationKey, agentId, cwd)` are deduplicated.
 * - `dispose()` tracks in-flight spawns and caches its promise so callers await full teardown.
 * - Desynchronized turns (timeout/abort) terminate the session rather than returning it to idle.
 */
export class AcpSessionPool {
  readonly #config: ResolvedAcpConfig;
  readonly #sessions = new Map<string, ManagedSession>();
  readonly #bindings = new Map<string, AcpConversationBinding>();
  readonly #spawningClients = new Set<AcpClient>();
  readonly #inFlightSpawns = new Map<string, Promise<ManagedSession>>();
  readonly #sweepTimer?: ReturnType<typeof setInterval>;
  #pendingSpawns = 0;
  #nextRef = 1;
  #disposed = false;
  #disposePromise?: Promise<void>;

  constructor(config: ResolvedAcpConfig) {
    this.#config = config;
    const sweepIntervalMs = Math.min(Math.max(Math.floor(config.idleTimeoutMs / 4), 5_000), 60_000);
    this.#sweepTimer = setInterval(() => {
      void this.reapIdleSessions();
    }, sweepIntervalMs);
    this.#sweepTimer.unref?.();
  }

  get config(): ResolvedAcpConfig {
    return this.#config;
  }

  listAgents(): readonly ResolvedAcpAgentConfig[] {
    return Object.values(this.#config.agents);
  }

  listSessions(): readonly AcpSessionSnapshot[] {
    return [...this.#sessions.values()]
      .sort((a, b) => a.ref - b.ref)
      .map((session) => this.#snapshot(session));
  }

  getConversationBinding(conversationKey: string): AcpConversationBinding | undefined {
    return this.#bindings.get(conversationKey);
  }

  /**
   * Bind an IM conversation to a default agent / working directory / existing session
   * (used by `acp use <agent|#id> [cwd]`).
   */
  async bindConversation(
    conversationKey: string,
    target: string,
    requestedCwd?: string,
  ): Promise<Readonly<{ binding: AcpConversationBinding; session?: AcpSessionSnapshot }>> {
    this.#assertAlive();
    const existing = this.resolveSession(target, conversationKey);
    if (existing) {
      const binding: AcpConversationBinding = {
        agentId: existing.agent.id,
        cwd: existing.cwd,
        sessionId: existing.sessionId,
      };
      this.#bindings.set(conversationKey, binding);
      existing.conversationKey = conversationKey;
      return { binding, session: this.#snapshot(existing) };
    }

    const agent = this.#requireAgent(target);
    const prevBinding = this.#bindings.get(conversationKey);
    const cwd = await resolveSafeCwd(
      requestedCwd,
      this.#config.allowedRoots,
      agent.defaultCwd ?? prevBinding?.cwd,
    );
    this.#assertAlive();

    const matching = this.#findReusableSession(conversationKey, agent.id, cwd);
    const binding: AcpConversationBinding = {
      agentId: agent.id,
      cwd,
      ...(matching ? { sessionId: matching.sessionId } : {}),
    };
    this.#bindings.set(conversationKey, binding);
    return { binding, ...(matching ? { session: this.#snapshot(matching) } : {}) };
  }

  /**
   * Resolve a session by short ref (`#1` / `1`) or `sessionId`.
   * When `conversationKey` is provided, lookup prefers sessions owned by that conversation
   * (and falls back to global match only when `allowCrossConversation` is true).
   */
  resolveSession(
    refOrId?: string,
    conversationKey?: string,
    options?: Readonly<{ allowCrossConversation?: boolean }>,
  ): ManagedSession | undefined {
    const trimmed = refOrId?.trim();
    if (!trimmed) {
      if (!conversationKey) return undefined;
      const binding = this.#bindings.get(conversationKey);
      if (binding?.sessionId) {
        const bound = this.#sessions.get(binding.sessionId);
        if (bound && !bound.client.isClosed) return bound;
      }
      const inConv = [...this.#sessions.values()]
        .filter((s) => s.conversationKey === conversationKey && !s.client.isClosed)
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
      return inConv[0];
    }

    const canAccess = (session: ManagedSession): boolean => {
      if (session.client.isClosed) return false;
      if (!conversationKey || options?.allowCrossConversation) return true;
      return !session.conversationKey || session.conversationKey === conversationKey;
    };

    const byId = this.#sessions.get(trimmed);
    if (byId && canAccess(byId)) return byId;

    const refMatch = /^#?(\d+)$/.exec(trimmed);
    if (refMatch) {
      const targetRef = Number(refMatch[1]);
      for (const session of this.#sessions.values()) {
        if (session.ref === targetRef && canAccess(session)) {
          return session;
        }
      }
    }
    return undefined;
  }

  async send(options: AcpSendOptions): Promise<AcpSendResult> {
    this.#assertAlive();
    if (options.signal?.aborted) {
      throw new Error('ACP request was aborted.');
    }
    const prompt = options.prompt.trim();
    if (!prompt) {
      throw new Error('ACP prompt cannot be empty.');
    }

    let managed: ManagedSession | undefined;
    let reused = false;

    if (options.sessionRef && !options.newSession) {
      managed = this.resolveSession(options.sessionRef, options.conversationKey, {
        allowCrossConversation: options.allowCrossConversation,
      });
      if (!managed) {
        throw new Error(`ACP session "${options.sessionRef}" not found or already closed.`);
      }
      reused = true;
    } else {
      const binding = this.#bindings.get(options.conversationKey);
      const agentId = options.agentId?.trim() || binding?.agentId || this.#config.defaultAgent;
      if (!agentId) {
        const available = Object.keys(this.#config.agents);
        throw new Error(
          available.length === 0
            ? 'No ACP agents are configured in zhin.config.yml (acp.agents).'
            : `Multiple ACP agents are configured (${available.join(', ')}); specify agent or set acp.defaultAgent.`,
        );
      }
      const agent = this.#requireAgent(agentId);
      // Honor explicit conversation binding cwd when using the bound agent; fallback to agent.defaultCwd.
      const fallbackCwd = (binding?.agentId === agent.id ? binding.cwd : undefined)
        ?? agent.defaultCwd
        ?? binding?.cwd;
      const cwd = await resolveSafeCwd(options.cwd, this.#config.allowedRoots, fallbackCwd);
      this.#assertAlive();

      if (!options.newSession) {
        managed = this.#findReusableSession(options.conversationKey, agent.id, cwd);
        reused = managed !== undefined;
      }
      if (!managed) {
        const dedupKey = options.newSession ? undefined : `${options.conversationKey}\0${agent.id}\0${cwd}`;
        const existingInFlight = dedupKey ? this.#inFlightSpawns.get(dedupKey) : undefined;
        if (existingInFlight) {
          managed = await existingInFlight;
          reused = true;
        } else {
          const spawnPromise = this.#spawnSession(agent, cwd, options.conversationKey, options.signal);
          if (dedupKey) {
            this.#inFlightSpawns.set(dedupKey, spawnPromise);
          }
          try {
            managed = await spawnPromise;
          } finally {
            if (dedupKey && this.#inFlightSpawns.get(dedupKey) === spawnPromise) {
              this.#inFlightSpawns.delete(dedupKey);
            }
          }
        }
      }
    }

    this.#assertAlive();
    if (managed.client.isClosed || !this.#sessions.has(managed.sessionId)) {
      throw new Error(`ACP session "${managed.sessionId}" closed before prompt started.`);
    }

    // Reserve session synchronously before microtask queue so idle reaper cannot touch it.
    managed.pendingCount += 1;
    managed.status = 'running';
    managed.lastActiveAt = Date.now();
    if (!options.allowCrossConversation || !managed.conversationKey) {
      managed.conversationKey = options.conversationKey;
      this.#bindings.set(options.conversationKey, {
        agentId: managed.agent.id,
        cwd: managed.cwd,
        sessionId: managed.sessionId,
      });
    }

    let wireStarted = false;
    try {
      const result = await this.#enqueuePrompt(managed, async () => {
        if (options.signal?.aborted) {
          throw new Error('ACP request was aborted.');
        }
        wireStarted = true;
        managed.lastActiveAt = Date.now();
        return managed.client.prompt(managed.remoteSessionId, prompt, {
          timeoutMs: this.#config.promptTimeoutMs,
          signal: options.signal,
          onUpdate: options.onUpdate,
          onPermission: options.onPermission,
        });
      });

      return {
        ...result,
        sessionId: managed.sessionId,
        ref: managed.ref,
        agentId: managed.agent.id,
        agentDisplayName: managed.agent.displayName,
        cwd: managed.cwd,
        reused,
      };
    } catch (error) {
      // Only tear down if the prompt actually reached the wire (otherwise session is still healthy).
      if (wireStarted) {
        await this.#terminateSession(managed);
      }
      throw error;
    } finally {
      managed.pendingCount = Math.max(0, managed.pendingCount - 1);
      if (managed.pendingCount === 0) {
        managed.status = 'idle';
      }
      managed.lastActiveAt = Date.now();
    }
  }

  cancel(
    refOrId?: string,
    conversationKey?: string,
    options?: Readonly<{ allowCrossConversation?: boolean }>,
  ): AcpSessionSnapshot | undefined {
    const session = this.resolveSession(refOrId, conversationKey, options);
    if (!session) return undefined;
    session.client.cancel(session.remoteSessionId);
    session.lastActiveAt = Date.now();
    return this.#snapshot(session);
  }

  async close(
    refOrId?: string,
    conversationKey?: string,
    options?: Readonly<{ allowCrossConversation?: boolean }>,
  ): Promise<readonly AcpSessionSnapshot[]> {
    const trimmed = refOrId?.trim().toLowerCase();
    if (trimmed === 'all') {
      const targets = [...this.#sessions.values()].filter((s) => (
        !conversationKey || options?.allowCrossConversation || !s.conversationKey || s.conversationKey === conversationKey
      ));
      const snapshots = targets.map((s) => this.#snapshot(s));
      await Promise.allSettled(targets.map((s) => this.#terminateSession(s)));
      return snapshots;
    }

    const session = this.resolveSession(refOrId, conversationKey, options);
    if (!session) return [];
    const snap = this.#snapshot(session);
    await this.#terminateSession(session);
    return [snap];
  }

  async reapIdleSessions(now = Date.now()): Promise<number> {
    const victims: ManagedSession[] = [];
    for (const session of this.#sessions.values()) {
      if (
        session.pendingCount === 0
        && session.status === 'idle'
        && now - session.lastActiveAt >= this.#config.idleTimeoutMs
      ) {
        victims.push(session);
      }
    }
    if (victims.length === 0) return 0;

    // Remove from pool synchronously before awaiting termination so send() cannot race and reuse them.
    for (const victim of victims) {
      this.#sessions.delete(victim.sessionId);
    }
    await Promise.allSettled(victims.map((victim) => this.#terminateSession(victim)));
    return victims.length;
  }

  dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise;
    this.#disposed = true;
    this.#disposePromise = this.#performDispose();
    return this.#disposePromise;
  }

  async #performDispose(): Promise<void> {
    if (this.#sweepTimer) clearInterval(this.#sweepTimer);
    const sessions = [...this.#sessions.values()];
    const spawning = [...this.#spawningClients];
    this.#sessions.clear();
    this.#bindings.clear();
    this.#inFlightSpawns.clear();
    await Promise.allSettled([
      ...sessions.map((session) => this.#terminateSession(session)),
      ...spawning.map((client) => client.close()),
    ]);
  }

  #assertAlive(): void {
    if (this.#disposed) {
      throw new Error('ACP session pool has been disposed.');
    }
  }

  #requireAgent(agentId: string): ResolvedAcpAgentConfig {
    const agent = this.#config.agents[agentId];
    if (!agent) {
      const available = Object.keys(this.#config.agents);
      throw new Error(
        available.length === 0
          ? `ACP agent "${agentId}" is not configured.`
          : `Unknown ACP agent "${agentId}". Available: ${available.join(', ')}.`,
      );
    }
    return agent;
  }

  #findReusableSession(
    conversationKey: string,
    agentId: string,
    cwd: string,
  ): ManagedSession | undefined {
    const binding = this.#bindings.get(conversationKey);
    if (binding?.sessionId) {
      const bound = this.#sessions.get(binding.sessionId);
      if (bound && !bound.client.isClosed && bound.agent.id === agentId && bound.cwd === cwd) {
        return bound;
      }
    }
    for (const session of this.#sessions.values()) {
      if (
        !session.client.isClosed
        && session.conversationKey === conversationKey
        && session.agent.id === agentId
        && session.cwd === cwd
      ) {
        return session;
      }
    }
    return undefined;
  }

  async #spawnSession(
    agent: ResolvedAcpAgentConfig,
    cwd: string,
    conversationKey: string,
    signal?: AbortSignal,
  ): Promise<ManagedSession> {
    this.#assertAlive();
    if (this.#sessions.size + this.#pendingSpawns >= this.#config.maxSessions) {
      await this.reapIdleSessions();
      this.#assertAlive();
    }
    if (this.#sessions.size + this.#pendingSpawns >= this.#config.maxSessions) {
      throw new Error(
        `ACP maxSessions limit (${this.#config.maxSessions}) reached; close an idle session first.`,
      );
    }

    this.#pendingSpawns += 1;
    const env = buildSafeChildEnv(agent.env);
    const ref = this.#nextRef++;
    const sessionId = `${agent.id}-${ref}`;

    const client = new AcpClient({
      command: agent.command,
      args: agent.args,
      cwd,
      env,
      onExit: ({ code, signal: exitSignal }) => {
        this.#sessions.delete(sessionId);
        logger.debug(`[ACP] agent "${agent.id}" exited (code=${String(code)}, signal=${String(exitSignal)})`);
      },
    });
    this.#spawningClients.add(client);

    try {
      await client.initialize({ signal });
      if (this.#disposed || client.isClosed) {
        throw new Error('ACP session pool disposed or process closed during initialize.');
      }
      const remoteSessionId = await client.createSession(cwd, { signal });
      if (this.#disposed || client.isClosed) {
        throw new Error('ACP session pool disposed or process closed during session/new.');
      }

      const now = Date.now();
      const managed: ManagedSession = {
        ref,
        sessionId,
        remoteSessionId,
        agent,
        cwd,
        client,
        createdAt: now,
        lastActiveAt: now,
        conversationKey,
        pendingCount: 0,
        status: 'idle',
        tail: Promise.resolve(),
      };
      this.#sessions.set(sessionId, managed);
      return managed;
    } catch (error) {
      await client.close();
      throw error;
    } finally {
      this.#spawningClients.delete(client);
      this.#pendingSpawns = Math.max(0, this.#pendingSpawns - 1);
    }
  }

  #enqueuePrompt<T>(session: ManagedSession, run: () => Promise<T>): Promise<T> {
    const result = session.tail.then(run, run);
    session.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async #terminateSession(session: ManagedSession): Promise<void> {
    this.#sessions.delete(session.sessionId);
    for (const [convKey, binding] of this.#bindings) {
      if (binding.sessionId === session.sessionId) {
        this.#bindings.set(convKey, { agentId: binding.agentId, cwd: binding.cwd });
      }
    }
    if (session.status === 'running') {
      session.client.cancel(session.remoteSessionId);
    }
    await session.client.close();
  }

  #snapshot(session: ManagedSession): AcpSessionSnapshot {
    return Object.freeze({
      ref: session.ref,
      sessionId: session.sessionId,
      agentId: session.agent.id,
      agentDisplayName: session.agent.displayName,
      cwd: session.cwd,
      status: session.status,
      ...(session.client.pid !== undefined ? { pid: session.client.pid } : {}),
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
      ...(session.conversationKey ? { conversationKey: session.conversationKey } : {}),
    });
  }
}
