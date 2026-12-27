import {
  attributePluginFailure,
  createCapabilitySlot,
  type CapabilityId,
  type CapabilitySlot,
  type FeatureId,
  type SetupCapabilityRegistration,
  type CapabilityRoot,
  type FeatureProvider,
} from '@zhin.js/kernel';

export function mergeSetupCapabilities(
  capabilities: Map<CapabilityId, CapabilitySlot>,
  registrations: readonly Readonly<SetupCapabilityRegistration>[],
  providers: ReadonlyMap<FeatureId, FeatureProvider>,
  rootsByFeature: ReadonlyMap<FeatureId, readonly CapabilityRoot[]>,
): void {
  for (const registration of registrations) {
    try {
      const provider = providers.get(registration.feature);
      const mounted = rootsByFeature.get(registration.feature)?.some(
        (root) => root.owner === registration.owner,
      );
      if (!provider || !mounted) {
        throw new Error(
          `Feature ${registration.feature} is not mounted for Plugin ${registration.owner}`,
        );
      }
      const definition = provider.authoring.validate(registration.definition, {
        owner: registration.owner,
        feature: registration.feature,
        localName: registration.localName,
        source: registration.source,
      });
      addCapabilitySlot(capabilities, createCapabilitySlot({
        owner: registration.owner,
        feature: registration.feature,
        localName: registration.localName,
        source: registration.source,
        definition,
        origin: 'setup',
      }));
    } catch (error) {
      throw attributePluginFailure(error, { owner: registration.owner, stage: 'setup' });
    }
  }
}

export function addCapabilitySlot(
  capabilities: Map<CapabilityId, CapabilitySlot>,
  slot: Readonly<CapabilitySlot>,
): void {
  const existing = capabilities.get(slot.id);
  if (existing) {
    const sources = existing.source === slot.source ? `twice in ${slot.source}` : `in ${existing.source} and ${slot.source}`;
    throw attributePluginFailure(new Error(
      `Duplicate ${slot.feature.replace(/^zhin\./u, '')} "${slot.localName}" (${slot.owner}): declared ${sources}; rename or remove one of them`,
    ), { owner: slot.owner, stage: 'capability' });
  }
  capabilities.set(slot.id, slot);
}

export function featureSetupAliases(
  providers: Iterable<FeatureProvider>,
): ReadonlyMap<string, FeatureId> {
  const aliases = new Map<string, FeatureId>();
  for (const provider of providers) {
    const method = provider.authoring.setupMethod;
    if (!method) continue;
    const existing = aliases.get(method);
    if (existing && existing !== provider.id) {
      throw new Error(`Duplicate Feature setup method ${method}: ${existing}, ${provider.id}`);
    }
    aliases.set(method, provider.id);
  }
  return aliases;
}

export function featureSetupNormalizers(
  providers: Iterable<FeatureProvider>,
): ReadonlyMap<string, (...args: unknown[]) => unknown> {
  const normalizers = new Map<string, (...args: unknown[]) => unknown>();
  for (const provider of providers) {
    const method = provider.authoring.setupMethod;
    const normalize = provider.authoring.normalizeSetupArgs;
    if (!method || !normalize) continue;
    normalizers.set(method, normalize);
  }
  return normalizers;
}
