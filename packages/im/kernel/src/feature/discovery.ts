import { capabilityId, type CapabilityId, type PluginId } from '../identity.js';
import { createCapabilitySlot, type CapabilitySlot } from '../capability.js';
import type {
  DiscoveredSource,
  DiscoveryHost,
  FeatureProvider,
  ValidationContext,
} from './provider.js';

export interface CapabilityRoot {
  readonly owner: PluginId;
  readonly packageRoot: string;
}

export interface DiscoverySelection {
  readonly capabilities: ReadonlySet<CapabilityId>;
}

export class DiscoveryConflictError extends Error {
  constructor(readonly source: string, readonly localName: string) {
    super(`Duplicate capability ${localName} discovered from ${source}`);
    this.name = 'DiscoveryConflictError';
  }
}

export class FeatureDiscovery {
  constructor(private readonly host: DiscoveryHost) {}

  async discover<TDefinition>(
    provider: FeatureProvider<TDefinition, unknown>,
    roots: readonly CapabilityRoot[],
    selection?: DiscoverySelection,
  ): Promise<readonly Readonly<CapabilitySlot<TDefinition>>[]> {
    const slots: CapabilitySlot<TDefinition>[] = [];
    const identities = new Set<string>();
    const sources = new Map<string, string>();

    const pending: Array<{
      readonly owner: CapabilityRoot['owner'];
      readonly discovered: DiscoveredSource;
      readonly context: CapabilityRoot & { readonly host: DiscoveryHost };
      readonly convention: FeatureProvider<TDefinition>['authoring']['conventions'][number];
    }> = [];

    for (const root of roots) {
      const context = { ...root, host: this.host };
      for (const convention of provider.authoring.conventions) {
        for await (const discovered of convention.discover(context)) {
          const identity = `${root.owner}\0${discovered.localName}`;
          // One package source may back multiple mounted Plugin instances.
          // Source conflicts are therefore owner-scoped, not path-global.
          const sourceIdentity = `${root.owner}\0${discovered.source}`;
          if (identities.has(identity) || sources.has(sourceIdentity)) {
            throw new DiscoveryConflictError(
              discovered.source,
              discovered.localName,
            );
          }
          identities.add(identity);
          sources.set(sourceIdentity, identity);
          const id = capabilityId(root.owner, provider.id, discovered.localName);
          if (selection && !selection.capabilities.has(id)) continue;
          pending.push({ owner: root.owner, discovered, context, convention });
        }
      }
    }

    if (pending.length === 0) return slots;
    const concurrency = Math.min(8, pending.length);
    const results = new Array<CapabilitySlot<TDefinition>>(pending.length);
    let nextIndex = 0;
    let failed = false;
    const runWorker = async (): Promise<void> => {
      while (!failed && nextIndex < pending.length) {
        const index = nextIndex++;
        const item = pending[index]!;
        const validation: ValidationContext = {
          owner: item.owner,
          feature: provider.id,
          localName: item.discovered.localName,
          source: item.discovered.source,
        };
        try {
          const loaded = await item.convention.load(item.discovered, item.context);
          if (failed) return;
          const definition = provider.authoring.validate(loaded, validation);
          results[index] = createCapabilitySlot({
            owner: item.owner,
            feature: provider.id,
            localName: item.discovered.localName,
            source: item.discovered.source,
            definition,
          });
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    slots.push(...results);
    return slots;
  }
}
