import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  configureAI,
  generateAIConfigJSON,
  generateAIConfigYaml,
  generateAIEnvVars,
  probeAIProviderConnectivity,
  PROVIDER_DEFAULT_BASE_URLS,
  providerEnvVarFor,
  providerSdkFor,
  RECOMMENDED_AI_DEFAULTS,
  materializeAIPlan,
  type AISetupConfig,
} from '../../src/wizard/ai';
import { inquirer } from '../../src/wizard/inquirer.js';

const aiConfig: AISetupConfig = {
  enabled: true,
  agentProvider: 'openai',
  providers: {
    openai: {
      apiKey: '${AI_API_KEY}',
      models: ['gpt-4o'],
    },
  },
  sessions: RECOMMENDED_AI_DEFAULTS.sessions,
  context: RECOMMENDED_AI_DEFAULTS.context,
  agent: RECOMMENDED_AI_DEFAULTS.agent,
  trigger: {
    respondToAt: true,
    respondToPrivate: true,
    prefixes: ['#'],
    ignorePrefixes: RECOMMENDED_AI_DEFAULTS.trigger.ignorePrefixes,
    timeout: RECOMMENDED_AI_DEFAULTS.trigger.timeout,
  },
  memoryMcp: false,
  mcpServers: [],
}

describe('create-zhin ai config', () => {
  it('generates recommended YAML defaults for sessions, context, agent, and trigger', () => {
    const yaml = generateAIConfigYaml(aiConfig)

    expect(yaml).toContain('sessions:')
    expect(yaml).toContain('useDatabase: true')
    expect(yaml).toContain('context:')
    expect(yaml).toContain('summaryThreshold: 50')
    expect(yaml).toContain('agent:')
    expect(yaml).toContain('execSecurity: deny')
    expect(yaml).not.toContain('plan:')
    expect(materializeAIPlan(aiConfig)).toMatchObject({ services: { openai: { driver: 'openai' } } })
    expect(yaml).not.toContain('toolSearch:')
    expect(yaml).not.toContain('defaultProvider:')
    expect(yaml).toContain('ignorePrefixes:')
    expect(yaml).toContain('memoryMcp: false')
  })

  it('generates parseable JSON AI config', () => {
    const json = `{${generateAIConfigJSON(aiConfig)}}`
    const parsed = JSON.parse(json)

    expect(parsed.ai.defaultProvider).toBeUndefined()
    expect(parsed.ai).not.toHaveProperty('plan')
    expect(materializeAIPlan(aiConfig)).toMatchObject({ purposes: { chat: { profile: 'openai:gpt-4o' } }, services: { openai: { driver: 'openai' } }, accounts: { openai: { auth: { source: 'env://AI_API_KEY' } } } })
    expect(parsed.ai.sessions.useDatabase).toBe(true)
    expect(parsed.ai.context.maxRecentMessages).toBe(100)
    expect(parsed.ai.agent.execSecurity).toBe('deny')
    expect(parsed.ai.trigger.timeout).toBe(60000)
  })

})

describe('openai-compatible and domestic providers baseUrl & drivers', () => {
  it('requires prefilled official baseUrl for zhipu/moonshot/qwen/siliconflow/openrouter/volcengine', () => {
    expect(PROVIDER_DEFAULT_BASE_URLS.zhipu).toBe('https://open.bigmodel.cn/api/paas/v4')
    expect(PROVIDER_DEFAULT_BASE_URLS.moonshot).toBe('https://api.moonshot.cn/v1')
    expect(PROVIDER_DEFAULT_BASE_URLS.qwen).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1')
    expect(PROVIDER_DEFAULT_BASE_URLS.siliconflow).toBe('https://api.siliconflow.cn/v1')
    expect(PROVIDER_DEFAULT_BASE_URLS.openrouter).toBe('https://openrouter.ai/api/v1')
    expect(PROVIDER_DEFAULT_BASE_URLS.volcengine).toBe('https://ark.cn-beijing.volces.com/api/v3')
    expect(providerSdkFor('zhipu')).toBe('openai-compatible')
    expect(providerSdkFor('moonshot')).toBe('openai-compatible')
    expect(providerSdkFor('qwen')).toBe('openai-compatible')
    expect(providerSdkFor('siliconflow')).toBe('openai-compatible')
    expect(providerSdkFor('openrouter')).toBe('openai-compatible')
    expect(providerSdkFor('volcengine')).toBe('openai-compatible')
    expect(providerSdkFor('minimax')).toBe('minimax')
    expect(PROVIDER_DEFAULT_BASE_URLS.openai).toBeUndefined()
  })

  it('materializes qwen and minimax plans with correct driver, protocol, and default baseUrl fallback', () => {
    const plan = materializeAIPlan({
      enabled: true,
      agentProvider: 'qwen',
      providers: {
        qwen: { apiKey: '${AI_API_KEY}', models: ['qwen-plus'] },
        minimax: { apiKey: '${AI_API_KEY}', models: ['MiniMax-M2.7'] },
      },
    })
    expect(plan).toMatchObject({
      services: {
        qwen: {
          driver: 'openai-compatible',
          options: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
          models: { 'qwen-plus': { protocol: 'openai-chat' } },
        },
        minimax: {
          driver: 'minimax',
          models: { 'MiniMax-M2.7': { protocol: 'anthropic-messages' } },
        },
      },
      purposes: { chat: { profile: 'qwen:qwen-plus' } },
    })
  })
})

describe('generateAIEnvVars', () => {
  it('escapes API keys containing special characters', () => {
    const env = generateAIEnvVars({
      enabled: true,
      providers: {
        openai: { apiKey: '${AI_API_KEY}', __envApiKey: 'sk-with space#hash' },
      },
    } as unknown as AISetupConfig)
    expect(env).toContain('AI_API_KEY="sk-with space#hash"')
  })

  it('returns empty string when disabled', () => {
    expect(generateAIEnvVars({ enabled: false })).toBe('')
  })

  it('emits provider-scoped env var and empty placeholder when __envApiKey is blank', () => {
    const env = generateAIEnvVars({
      enabled: true,
      providers: {
        deepseek: { apiKey: '${DEEPSEEK_API_KEY}', __envApiKey: '' },
      },
    } as unknown as AISetupConfig)
    expect(env).toContain('DEEPSEEK_API_KEY=')
    expect(env).not.toContain('AI_API_KEY=')
  })

  it('derives provider-scoped env var names', () => {
    expect(providerEnvVarFor('openai')).toBe('OPENAI_API_KEY')
    expect(providerEnvVarFor('deepseek')).toBe('DEEPSEEK_API_KEY')
    expect(providerEnvVarFor('anthropic')).toBe('ANTHROPIC_API_KEY')
    expect(providerEnvVarFor('openai-compatible')).toBe('OPENAI_COMPATIBLE_API_KEY')
  })
})

describe('probeAIProviderConnectivity', () => {
  it('returns ok on 200 response for openai with bearer token', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }))
    const res = await probeAIProviderConnectivity({
      provider: 'openai',
      apiKey: 'sk-test',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(res.ok).toBe(true)
    expect(res.status).toBe(200)
    expect(res.endpoint).toBe('https://api.openai.com/v1/models')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: { authorization: 'Bearer sk-test' },
      }),
    )
  })

  it('returns ok: false on 401 authentication failure without throwing', async () => {
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }))
    const res = await probeAIProviderConnectivity({
      provider: 'deepseek',
      apiKey: 'sk-bad',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(res.ok).toBe(false)
    expect(res.status).toBe(401)
    expect(res.message).toContain('401')
  })

  it('returns ok: false on network or timeout error without throwing', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('network timeout')
    })
    const res = await probeAIProviderConnectivity({
      provider: 'ollama',
      host: 'http://127.0.0.1:11434',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(res.ok).toBe(false)
    expect(res.endpoint).toBe('http://127.0.0.1:11434/api/tags')
    expect(res.message).toContain('network timeout')
  })
})

describe('configureAI 3-step quickstart wizard', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('allows empty API key, skips probe, emits placeholder env var, and auto-applies recommended defaults', async () => {
    const answers = [
      { enableAI: true },
      { provider: 'deepseek' },
      { apiKey: '' },
      { modelPreset: 'deepseek-chat' },
      { customizeAdvanced: false },
    ]
    const promptSpy = vi.spyOn(inquirer, 'prompt').mockImplementation(async () => answers.shift() as never)
    const fetchMock = vi.fn()
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const config = await configureAI('zh-CN', { fetchImpl: fetchMock as unknown as typeof fetch })

    expect(promptSpy).toHaveBeenCalledTimes(5)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(config.enabled).toBe(true)
    expect(config.agentProvider).toBe('deepseek')
    expect(config.providers?.deepseek?.apiKey).toBe('${DEEPSEEK_API_KEY}')
    expect(config.providers?.deepseek?.models).toEqual(['deepseek-chat'])
    expect(config.agent?.execSecurity).toBe('deny')
    expect(config.trigger?.respondToAt).toBe(true)
    expect(generateAIEnvVars(config)).toContain('DEEPSEEK_API_KEY=')
  })

  it('runs connectivity probe when API key is provided and supports retry then pass', async () => {
    const answers = [
      { enableAI: true },
      { provider: 'openai' },
      { apiKey: 'sk-bad' },
      { probeAction: 'retry' },
      { apiKey: 'sk-good' },
      { modelPreset: 'gpt-4o' },
      { customizeAdvanced: false },
    ]
    vi.spyOn(inquirer, 'prompt').mockImplementation(async () => answers.shift() as never)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('bad key', { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))

    const config = await configureAI('en', { fetchImpl: fetchMock as unknown as typeof fetch })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(config.providers?.openai?.apiKey).toBe('${OPENAI_API_KEY}')
    expect(generateAIEnvVars(config, 'en')).toContain('OPENAI_API_KEY=sk-good')
  })
})
