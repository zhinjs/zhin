export { openAiProvider, anthropicProvider, googleProvider, deepSeekProvider, miniMaxProvider,
  ollamaProvider, openAiCompatibleProvider, cloudflareProvider } from './api-key.js';
export { codexProvider, claudeSubscriptionProvider, openCodeGoProvider, openCodeZenProvider } from './subscriptions.js';
export { antigravityProvider } from './antigravity.js';
export { codexAppServerProvider, type CodexAppServerServiceOptions } from './codex-app-server.js';
export { ProviderAuthenticationError, ProviderPreparationError } from './oauth.js';
export { ProviderProtocolError } from './errors.js';
export { CODEX_DEFAULT_CLIENT_VERSION, type CodexServiceOptions, type AntigravityServiceOptions } from './schema.js';
export {
  MODEL_CAPABILITY_CATALOG,
  inferModelCapabilities,
  inferDefaultModelInput,
  applyModelCapabilityDefaults,
  type ModelCapabilityBaseline,
  type ModelCapabilityCatalogEntry,
  type InferModelCapabilitiesInput,
} from './model-capability-catalog.js';
export {
  MODEL_BENCHMARK_CATALOG,
  MODEL_BENCHMARK_SNAPSHOT_DATE,
  normalizeHarnessProfileSetting,
  resolveHarnessProfile,
  type HarnessProfile,
  type HarnessProfileSetting,
  type ModelBenchmarkSource,
  type ModelBenchmarkScores,
  type ModelBenchmarkCatalogEntry,
  type ModelBenchmarkResolution,
} from './model-benchmark-catalog.js';

import { openAiProvider, anthropicProvider, googleProvider, deepSeekProvider, miniMaxProvider, ollamaProvider, openAiCompatibleProvider, cloudflareProvider } from './api-key.js';
import { codexProvider, claudeSubscriptionProvider, openCodeGoProvider, openCodeZenProvider } from './subscriptions.js';
import { antigravityProvider } from './antigravity.js';
import { codexAppServerProvider } from './codex-app-server.js';

/** Installed by the optional AI Host in its single setup declaration. No clients or credentials. */
export const builtinAiProviders = Object.freeze([
  openAiProvider, anthropicProvider, googleProvider, deepSeekProvider, miniMaxProvider,
  ollamaProvider, openAiCompatibleProvider, cloudflareProvider, codexProvider,
  claudeSubscriptionProvider, openCodeGoProvider, openCodeZenProvider, antigravityProvider, codexAppServerProvider,
]);
