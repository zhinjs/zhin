import { describe, expect, it } from 'vitest'
import { isSensitiveLogKey, LOG_MASK, maskLogSecrets } from '../src/log-masking.js'
import * as logger from '../src/index.js'

describe('maskLogSecrets', () => {
  it('is exported from the package entry', () => {
    expect(logger.maskLogSecrets).toBe(maskLogSecrets)
    expect(logger.isSensitiveLogKey).toBe(isSensitiveLogKey)
    expect(LOG_MASK).toBe('[redacted]')
  })

  it.each([
    ['token=abc123', 'token=[redacted]'],
    ['token: abc123', 'token: [redacted]'],
    ['token = "abc 123"', 'token = "[redacted]"'],
    ["password: 'hunter2'", "password: '[redacted]'"],
    ['--token=abc123 --verbose', '--token=[redacted] --verbose'],
    ['BOT_TOKEN=abc123; next', 'BOT_TOKEN=[redacted]; next'],
  ])('masks key/value form %s', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it('masks JSON quoted keys in any case and naming style', () => {
    const json = JSON.stringify({
      token: 't-1', secret: 's-2', password: 'p-3', apiKey: 'k-4', access_token: 'a-5', appSecret: 'x-6',
      'client-secret': 'c-7', API_KEY: 'k-8', Password: 'p-9', refreshToken: 'r-10', key: 'k-11', name: 'bot',
    })
    const masked = maskLogSecrets(json)
    for (const secret of ['t-1', 's-2', 'p-3', 'k-4', 'a-5', 'x-6', 'c-7', 'k-8', 'p-9', 'r-10', 'k-11']) {
      expect(masked).not.toContain(`"${secret}"`)
    }
    expect(masked).toContain('"appSecret":"[redacted]"')
    expect(masked).toContain('"access_token":"[redacted]"')
    expect(masked).toContain('"name":"bot"')
    expect(JSON.parse(masked)).toMatchObject({ token: LOG_MASK, apiKey: LOG_MASK, name: 'bot' })
  })

  it('masks spaced, numeric, escaped and inspect-style object values', () => {
    expect(maskLogSecrets('{ "password" : 123456 }')).toBe('{ "password" : [redacted] }')
    expect(maskLogSecrets('{\\"token\\":\\"abc\\",\\"user\\":\\"u\\"}')).toBe('{\\"token\\":\\"[redacted]\\",\\"user\\":\\"u\\"}')
    expect(maskLogSecrets("{ appSecret: 'abc', id: 3 }")).toBe("{ appSecret: '[redacted]', id: 3 }")
    expect(maskLogSecrets('{"token":"a\\"b","x":1}')).toBe('{"token":"[redacted]","x":1}')
  })

  it.each([
    ['Authorization: Bearer abc.def.ghi', 'Authorization: Bearer [redacted]'],
    ['authorization: basic Zm9vOmJhcg==', 'authorization: basic [redacted]'],
    ['Authorization: Token abcdef', 'Authorization: Token [redacted]'],
    ['Authorization: raw-credential', 'Authorization: [redacted]'],
    ['{"Authorization":"Bearer abc.def"}', '{"Authorization":"Bearer [redacted]"}'],
    ['Proxy-Authorization: Basic Zm9vOmJhcg==', 'Proxy-Authorization: Basic [redacted]'],
    ['X-Api-Key: k-123', 'X-Api-Key: [redacted]'],
    ['sent with Bearer eyJhbGciOiJIUzI1NiJ9.payload', 'sent with Bearer [redacted]'],
  ])('masks authorization form %s', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it('masks URL query parameters and keeps the rest of the URL', () => {
    expect(maskLogSecrets('GET https://api.example.com/v1?access_token=at-1&page=2')).toBe('GET https://api.example.com/v1?access_token=[redacted]&page=2')
    expect(maskLogSecrets('https://h/cb?a=1&key=k-1&sign=s-1#frag')).toBe('https://h/cb?a=1&key=[redacted]&sign=[redacted]#frag')
    expect(maskLogSecrets('url=https://h/?secret=s-1&ts=1')).toBe('url=https://h/?secret=[redacted]&ts=1')
    expect(maskLogSecrets('wss://h/ws?signature=abc&t=1')).toBe('wss://h/ws?signature=[redacted]&t=1')
  })

  it('masks values wrapped in ANSI colour codes', () => {
    expect(maskLogSecrets('\x1b[36mtoken\x1b[39m=\x1b[33mabc123\x1b[39m done')).toBe('\x1b[36mtoken\x1b[39m=\x1b[33m[redacted]\x1b[39m done')
  })

  it('masks a whole cookie header', () => {
    expect(maskLogSecrets('Cookie: SESSDATA=abc; bili_jct=def')).toBe('Cookie: [redacted]')
  })

  it.each([
    'monkey: banana42',
    'monkey=banana42',
    'turkey: 3, hotkey: ctrl+k',
    'primaryKey: id, cacheKey: user:1, publicKey: pk',
    'max_tokens: 4096, input_tokens: 12, tokenCount: 5, token_type: bearer',
    'tokenFile: /run/secrets/bot',
    'token: null, password: false',
    'password: [redacted]',
    '[2026-11-05 09:08:07.006][INFO] [agent] reply sent in 12ms',
    'Basic usage: see https://example.com/docs?page=2',
    'The secret is out, the token was spent.',
    '',
  ])('leaves %j alone', (input) => {
    expect(maskLogSecrets(input)).toBe(input)
  })

  it('classifies key names', () => {
    for (const name of ['token', 'TOKEN', 'access_token', 'accessToken', 'accesstoken', 'appSecret', 'client-secret', 'apiKey', 'api_key', 'API-KEY', 'APIKey', 'x-api-key', 'key', 'sign', 'password', 'db_password', 'Authorization']) {
      expect(isSensitiveLogKey(name), name).toBe(true)
    }
    for (const name of ['monkey', 'primaryKey', 'cacheKey', 'hotkey', 'max_tokens', 'tokens', 'tokenCount', 'token_type', 'name', 'user', 'https']) {
      expect(isSensitiveLogKey(name), name).toBe(false)
    }
  })

  it('stays linear on long and adversarial lines', () => {
    const inputs = [
      'a'.repeat(64 * 1024),
      'token-'.repeat(11_000),
      '"a":"'.repeat(13_000),
      'x=1 '.repeat(16_000),
      'token='.repeat(11_000),
      '\\"'.repeat(30_000),
      '\x1b[1m'.repeat(15_000),
      'Bearer '.repeat(9_000),
      '-'.repeat(64 * 1024),
      'k:'.repeat(32_000),
    ]
    const started = performance.now()
    for (const input of inputs) maskLogSecrets(input)
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('handles a large volume of log lines quickly', () => {
    const lines = Array.from({ length: 20_000 }, (_, index) =>
      `[2026-11-05 09:08:07.006][INFO] [plugin-${index % 7}] handled message ${index} in ${index % 90}ms user=u${index} status: ok`)
    const started = performance.now()
    for (const line of lines) expect(maskLogSecrets(line)).toBe(line)
    expect(performance.now() - started).toBeLessThan(3_000)
  })

  it('masks every value in a long line with many secrets', () => {
    const line = Array.from({ length: 2_000 }, (_, index) => `token=t${index}`).join(' ')
    const masked = maskLogSecrets(line)
    expect(masked).not.toMatch(/token=t\d/)
    expect(masked.split('token=[redacted]')).toHaveLength(2_001)
  })
})

describe('transports use the shared masking rules', () => {
  it('ConsoleTransport masks when asked and keeps its unmasked default', async () => {
    const { ConsoleTransport } = await import('../src/logger.js')
    const written: string[] = []
    const original = console.log
    console.log = (value: string) => { written.push(value) }
    try {
      new ConsoleTransport({ maskSensitive: true }).write('login {"token":"abc"} monkey: banana42')
      new ConsoleTransport().write('token=abc')
    } finally {
      console.log = original
    }
    expect(written).toEqual(['login {"token":"[redacted]"} monkey: banana42', 'token=abc'])
  })
})
