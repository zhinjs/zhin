import { isWholeEnvironmentReference, Schema } from 'zhin.js';

/** Authoring declaration; scripts/sync-plugin-config-schemas.mjs generates the packaged schema.json for Runtime and Console. */
export const codeRunnerConfig = Schema.object({
  provider: Schema.union([
    Schema.const('piston'),
    Schema.const('glot'),
  ])
    .default('piston')
    .description('运行后端协议（piston / glot）')
    .i18n({ en: { description: 'Backend protocol (piston or glot).' } })
    .effect('reload')
    .fieldLevels(['global']),
  endpoint: Schema.string()
    .default('')
    .description('后端执行 URL（支持 ${CODE_RUNNER_ENDPOINT}）')
    .i18n({ en: { description: 'Backend execute URL (supports ${CODE_RUNNER_ENDPOINT}).' } })
    .effect('reload')
    .fieldLevels(['global']),
  token: Schema.string()
    .secret()
    .description('后端访问令牌（可选，建议写 ${CODE_RUNNER_TOKEN}）')
    .i18n({ en: { description: 'Optional backend token (prefer ${CODE_RUNNER_TOKEN}).' } })
    .effect('reload')
    .fieldLevels(['global']),
}).featureLevels(['global', 'adapter', 'endpoint', 'conversation']);

export type CodeRunnerConfig = Schema.Output<typeof codeRunnerConfig>;

export interface CodeRunnerBackend {
  readonly provider: 'piston' | 'glot';
  readonly endpoint: string;
  readonly token?: string;
}

/** Missing or blank fields mean "not configured"; never fall back to a hard-coded public service. */
export function resolveCodeRunnerBackend(config: Partial<CodeRunnerConfig> | undefined): CodeRunnerBackend | undefined {
  const endpoint = typeof config?.endpoint === 'string' ? config.endpoint.trim() : '';
  // An unexpanded `${ENV}` reference (the shared plugin-runtime parser) means the variable is missing: unconfigured.
  if (!endpoint || isWholeEnvironmentReference(endpoint)) return undefined;
  const token = typeof config?.token === 'string' && config.token.trim() && !isWholeEnvironmentReference(config.token.trim())
    ? config.token.trim()
    : undefined;
  return { provider: config?.provider === 'glot' ? 'glot' : 'piston', endpoint, ...(token ? { token } : {}) };
}
