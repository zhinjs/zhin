import {
  isLocale,
  projectLocaleToken,
  resolveLocale,
  type CapabilitySlot,
  type PluginId,
  type RuntimeSnapshot,
  OwnerCapabilityIndex,
  createCapabilityContext,
  type OwnerCapabilityEntry,
  type CapabilityOperationFactory,
} from '@zhin.js/kernel';
import type {
  AgentToolDefinition,
  ToolApproval,
  ToolExecutionContext,
  ToolRisk,
  ToolRiskCategory,
  ToolInvocationContext,
  ToolScope,
  ToolAvailabilityContext,
} from './definition.js';
import { parseToolInputSchema, type ToolInputSchema } from './input-schema.js';

export interface ToolDescriptor {
  readonly owner: PluginId;
  readonly name: string;
  readonly qualifiedName: string;
  readonly description: string;
  readonly minimalDescription?: string;
  readonly inputSchema?: ToolInputSchema;
  readonly requiresApproval: ToolApproval;
  /** Declared hard-gate risk (ADR 0036); absent means not declared. */
  readonly risk?: ToolRisk;
  readonly riskCategory?: ToolRiskCategory;
  readonly adapter?: string;
  readonly platforms?: readonly string[];
  readonly requiresCapabilities?: readonly string[];
  readonly scopes?: readonly ToolScope[];
  readonly currentConversationBotRoles?: readonly string[];
  readonly permissions?: readonly string[];
  readonly tags?: readonly string[];
  readonly keywords?: readonly string[];
  readonly hidden?: boolean;
  /** Author opt-in to stay in the model's tool list every turn; absent means deferred. */
  readonly alwaysLoaded?: boolean;
  /** Author declared the tool read-only; absent means not declared (treated as writing). */
  readonly readOnly?: boolean;
  readonly placement?: AgentToolDefinition['placement'];
  readonly source: string;
}

export interface ToolExecuteRequest<TInput = unknown> {
  readonly requester: PluginId;
  readonly name: string;
  readonly input: TInput;
  readonly invocation: ToolInvocationContext;
  readonly snapshot?: RuntimeSnapshot;
  readonly operation?: CapabilityOperationFactory;
}

export class ToolIndex {
  readonly $projection = 'zhin.tool-index/1' as const;
  readonly #index: OwnerCapabilityIndex<AgentToolDefinition>;

  constructor(
    slots: readonly Readonly<CapabilitySlot<AgentToolDefinition>>[],
    private readonly snapshot: RuntimeSnapshot,
  ) {
    this.#index = new OwnerCapabilityIndex(slots, snapshot);
  }

  list(): readonly ToolDescriptor[] {
    return this.#index.entries().map(toDescriptor);
  }

  visible(requester: PluginId): readonly ToolDescriptor[] {
    return this.#index.visible(requester).map(toDescriptor);
  }

  has(requester: PluginId, name: string): boolean {
    return this.#index.resolve(requester, name) !== undefined;
  }

  /** Read eligibility without executing the tool or exposing its predicate to the model. */
  isAvailable(requester: PluginId, name: string, context: ToolAvailabilityContext): boolean {
    const entry = this.#index.resolve(requester, name);
    if (!entry) throw new Error(`Unknown Agent Tool ${name} for ${requester}`);
    const predicate = entry.slot.definition.isAvailable;
    if (!predicate) return true;
    const available = predicate(Object.freeze({ sessionKey: context.sessionKey, origin: context.origin,
      ...(context.accountProfile ? { accountProfile: Object.freeze({ writableFields: Object.freeze([...context.accountProfile.writableFields]) }) } : {}),
      ...(context.principal ? { principal: Object.freeze({ subjectId: context.principal.subjectId, roles: Object.freeze([...context.principal.roles]) }) } : {}),
    }));
    if (typeof available !== 'boolean') {
      throw new TypeError(`Agent Tool ${entry.qualifiedName} isAvailable must return a boolean`);
    }
    return available;
  }

  async execute<TInput = unknown, TResult = unknown>({ requester, name, input, invocation,
    snapshot: operationSnapshot = this.snapshot, operation: operationFactory }: ToolExecuteRequest<TInput>): Promise<TResult> {
    // An unchanged projection may be reused; each operation owns its snapshot.
    const index = operationSnapshot === this.snapshot
      ? this.#index
      : new OwnerCapabilityIndex(
        this.#index.entries().map((entry) => entry.slot), operationSnapshot,
      );
    const entry = index.resolve(requester, name);
    if (!entry) throw new Error(`Unknown Agent Tool ${name} for ${requester}`);
    const parsed = parseToolInputSchema(entry.slot.definition.inputSchema, input);
    if (!parsed.ok) {
      throw new TypeError(`Invalid Agent Tool input for ${entry.qualifiedName}: ${parsed.error}`);
    }
    const expectedAdapter = entry.slot.definition.adapter;
    if (expectedAdapter && invocation.client?.adapter !== expectedAdapter) {
      throw new Error(`Agent Tool ${entry.qualifiedName} requires adapter ${expectedAdapter}`);
    }
    const operation = operationFactory?.create({ owner: entry.owner, signal: invocation.signal });
    try {
      const resolvedLocale = isLocale(invocation.locale) ? invocation.locale
        : resolveLocale(operationSnapshot.resources.get(entry.owner)?.get(projectLocaleToken.id));
      const capability = createCapabilityContext({ snapshot: operationSnapshot, ownerId: entry.owner, signal: invocation.signal, operation, locale: resolvedLocale });
      const context = {
        ...capability,
        locale: resolvedLocale,
        signal: capability.signal,
        traceId: invocation.traceId,
        turnId: invocation.turnId,
        sessionKey: invocation.sessionKey,
        origin: Object.freeze({ ...invocation.origin }),
        principal: Object.freeze({
          subjectId: invocation.principal.subjectId,
          displayName: invocation.principal.displayName,
          roles: Object.freeze([...invocation.principal.roles]),
        }),
        policy: Object.freeze({
          permissions: Object.freeze([...invocation.policy.permissions]),
          unattended: invocation.policy.unattended,
          network: Object.freeze({
            enabled: invocation.policy.network.enabled,
            httpsOnly: invocation.policy.network.httpsOnly,
            allowedDomains: Object.freeze([...(invocation.policy.network.allowedDomains ?? [])]),
          }),
          ...(invocation.policy.shell
            ? { shell: Object.freeze({ ...invocation.policy.shell }) }
            : {}),
          ...(invocation.policy.filesystem
            ? { filesystem: Object.freeze({ ...invocation.policy.filesystem }) }
            : {}),
        }),
        ...(invocation.question ? { question: invocation.question } : {}),
        ...(invocation.selfProfile ? { selfProfile: invocation.selfProfile } : {}),
        ...(invocation.effects ? { effects: invocation.effects } : {}),
      } as ToolExecutionContext;
      Object.defineProperty(context, '$client', {
        enumerable: true,
        get: () => invocation.client?.get(),
      });
      Object.freeze(context);
      return await entry.slot.definition.execute(parsed.data as TInput, context) as TResult;
    } finally {
      try { await operation?.resources?.close(); } catch { /* Cleanup never replaces the tool's actual outcome. */ }
    }
  }
}

function toDescriptor(entry: OwnerCapabilityEntry<AgentToolDefinition>): ToolDescriptor {
  const definition = entry.slot.definition;
  return Object.freeze({
    owner: entry.owner,
    name: entry.name,
    qualifiedName: entry.qualifiedName,
    description: definition.description,
    ...(definition.minimalDescription ? { minimalDescription: definition.minimalDescription } : {}),
    inputSchema: definition.inputSchema,
    requiresApproval: definition.requiresApproval,
    // Only declared values are copied, so existing descriptors stay unchanged.
    ...(definition.risk ? { risk: definition.risk } : {}),
    ...(definition.riskCategory ? { riskCategory: definition.riskCategory } : {}),
    ...(definition.adapter ? { adapter: definition.adapter } : {}),
    platforms: definition.platforms,
    ...(definition.requiresCapabilities?.length ? { requiresCapabilities: definition.requiresCapabilities } : {}),
    scopes: definition.scopes,
    currentConversationBotRoles: definition.currentConversationBotRoles,
    permissions: definition.permissions,
    tags: definition.tags,
    keywords: definition.keywords,
    hidden: definition.hidden,
    // Only an explicit `true` opts in, so existing descriptors stay unchanged.
    ...(definition.alwaysLoaded === true ? { alwaysLoaded: true } : {}),
    ...(definition.readOnly === true ? { readOnly: true } : {}),
    placement: definition.placement,
    source: entry.source,
  });
}

/** Recognize the versioned projection across generation module identities. */
export function isToolIndex(value: unknown): value is ToolIndex {
  return !!value && typeof value === 'object'
    && (value as { readonly $projection?: unknown }).$projection === 'zhin.tool-index/1';
}
