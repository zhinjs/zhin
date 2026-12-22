import { resolveTurnCapabilities, type AdapterCapabilityProfile, type AdapterIndex } from 'zhin.js/adapter';

/** The capability query of an AdapterIndex whose endpoints all declare `profile` (none = unknown endpoint). */
export function createAdapterFixture(profile?: AdapterCapabilityProfile): Pick<AdapterIndex, 'turnCapabilities'> {
  return {
    turnCapabilities: (_id, input) => profile && resolveTurnCapabilities({ ...input, profile }),
  };
}
