import type { CapabilitySlot, PluginId, RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import {
  OwnerCapabilityIndex,
  type OwnerCapabilityEntry,
} from '@zhin.js/feature-kit';
import type { SkillDefinition } from './definition.js';

export interface SkillDescriptor extends SkillDefinition {
  readonly owner: PluginId;
  readonly qualifiedName: string;
  readonly source: string;
}

export class SkillIndex {
  readonly $projection = 'zhin.skill-index/1' as const;
  readonly #index: OwnerCapabilityIndex<SkillDefinition>;

  constructor(
    slots: readonly Readonly<CapabilitySlot<SkillDefinition>>[],
    snapshot: RuntimeSnapshot,
  ) {
    this.#index = new OwnerCapabilityIndex(slots, snapshot);
  }

  list(): readonly SkillDescriptor[] {
    return this.#index.entries().map(toDescriptor);
  }

  visible(requester: PluginId): readonly SkillDescriptor[] {
    return this.#index.visible(requester).map(toDescriptor);
  }

  get(requester: PluginId, name: string): SkillDescriptor | undefined {
    const entry = this.#index.resolve(requester, name);
    return entry ? toDescriptor(entry) : undefined;
  }
}

function toDescriptor(entry: OwnerCapabilityEntry<SkillDefinition>): SkillDescriptor {
  const definition = entry.slot.definition;
  const descriptors = Object.getOwnPropertyDescriptors(definition);
  const target = Object.defineProperties({}, {
    ...descriptors,
    owner: { value: entry.owner, enumerable: true },
    qualifiedName: { value: entry.qualifiedName, enumerable: true },
    source: { value: entry.source, enumerable: true },
  }) as SkillDescriptor;
  return Object.freeze(target);
}

/** Recognize the versioned projection across generation module identities. */
export function isSkillIndex(value: unknown): value is SkillIndex {
  return !!value && typeof value === 'object'
    && (value as { readonly $projection?: unknown }).$projection === 'zhin.skill-index/1';
}
