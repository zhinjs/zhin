import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { isSensitiveLogKey, keyWords, LOG_MASK, maskLogChunk, maskLogSecrets } from '../src/log-masking.js'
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
    // Alone on its line, the value runs to the line end (`;` is not a stop outside a URL query).
    ['BOT_TOKEN=abc123; next', 'BOT_TOKEN=[redacted]'],
    ['log BOT_TOKEN=abc123; next', 'log BOT_TOKEN=[redacted] next'],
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

  // `structureSpan` used to give up on a bracket at the line end, and only `token`-like members were masked.
  describe('values that go on after their line', () => {
    const inspected = inspect({
      user: 'bot',
      headers: { 'set-cookie': ['SESSDATA=S3CRET-1; Path=/; Domain=.example.com; Expires=Wed', 'bili_jct=S3CRET-2; Path=/; Domain=.example.com'], server: 'nginx/1.27 on a host with a long name' },
      credentials: { x: 'S3CRET-3 '.repeat(5), nested: { y: ['S3CRET-4 '.repeat(6), 'S3CRET-5 '.repeat(6)] } },
      retries: 3,
    }, { depth: null })

    it('masks multi-line arrays and objects of util.inspect and pretty JSON', () => {
      expect(inspected).toMatch(/'set-cookie': \[\n/u)
      const masked = maskLogSecrets(`response ${inspected}`)
      expect(masked).not.toContain('S3CRET')
      expect(masked).toContain("    'set-cookie': [\n      [redacted]\n      [redacted]\n    ],\n    server: 'nginx/1.27 on a host with a long name'")
      expect(masked).toContain("  user: 'bot',")
      expect(masked).toMatch(/\n {2}\},\n {2}retries: 3\n\}$/u)

      const json = JSON.stringify({ credentials: { x: 'S3CRET' }, cookies: ['S3CRET'], name: 'bot' }, null, 2)
      expect(maskLogSecrets(json)).toBe('{\n  "credentials": {\n    [redacted]\n  },\n  "cookies": [\n    [redacted]\n  ],\n  "name": "bot"\n}')
    })

    it('masks objects printed with a class, collection or reference prefix', () => {
      class Creds { a = 'S3CRET '.repeat(8); b = 'S3CRET '.repeat(8) }
      class List extends Array<string> {}
      const circular: Record<string, unknown> = { a: 'S3CRET '.repeat(12) }
      circular.self = circular
      const long = 'S3CRET '.repeat(8)
      for (const credentials of [
        new Creds(), Object.assign(Object.create(null), { a: long, b: long }), circular,
        new Map([['a', long], ['b', long]]), new Set([long, long]), List.from([long, long]),
        Object.assign(Object.create(null), { a: 'S3CRET' }), new Map([['a', 'S3CRET']]),
      ]) {
        const masked = maskLogSecrets(inspect({ credentials, name: 'bot' }))
        expect(masked).not.toContain('S3CRET')
        expect(masked).toContain("name: 'bot'")
        expect(maskLogSecrets(masked)).toBe(masked)
      }
    })

    it('is idempotent when a string ends in a key word', () => {
      const once = maskLogSecrets("{\n  message: 'Invalid token: ' +\n    'detail'\n}")
      expect(once).toContain("\n    'detail'\n}")
      expect(maskLogSecrets(once)).toBe(once)
    })

    it('masks coloured inspect output', () => {
      const masked = maskLogSecrets(inspect({ cookies: ['S3CRET '.repeat(8), 'S3CRET '.repeat(8)], name: 'bot' }, { colors: true }))
      expect(masked).not.toContain('S3CRET')
      expect(masked).toContain("name: \x1b[32m'bot'\x1b[39m")
    })

    it.each([
      ['password: |\n  S3CRET one\n\n  S3CRET two\nuser: bob', 'password: [redacted]\n  [redacted]\n\n  [redacted]\nuser: bob'],
      ['- password: >-\n    S3CRET\n  user: bob', '- password: [redacted]\n    [redacted]\n  user: bob'],
      ['credentials:\n  sess: S3CRET\r\n  other: S3CRET\r\nuser: bob', 'credentials:\n  [redacted]\r\n  [redacted]\r\nuser: bob'],
      ["{\n  password: 'S3CRET\\n' +\n    'S3CRET',\n  user: 'bob'\n}", "{\n  password: '[redacted]' +\n    [redacted]\n  user: 'bob'\n}"],
      ["credentials: { a: 'S3CRET',\n  b: 'S3CRET' }\nuser: bob", 'credentials: [redacted]\n  [redacted]\nuser: bob'],
      ['login password: hunter2 {\n  S3CRET\n}', 'login password: [redacted] {\n  [redacted]\n}'],
      ['password: | # old password: S3CRET\n  S3CRET', 'password: [redacted]\n  [redacted]'],
      ['DB_PASSWORD=abc {x} S3CRET', 'DB_PASSWORD=[redacted]'],
      ['Set-Cookie: a {}; S3CRET', 'Set-Cookie: [redacted]'],
      ["credentials: Map(1) { a: 'S3CRET' }, name: 'bot'", "credentials: [redacted], name: 'bot'"],
      ["{ credentials: T [Tag] { a: 'S3CRET' } }", '{ credentials: [redacted] }'],
      ['password: &a |\n  S3CRET', 'password: [redacted]\n  [redacted]'],
      ['export TOKEN="abc\\\nS3CRET"', 'export TOKEN="[redacted]"'],
      ['password: | # note\n  S3CRET\nuser: bob', 'password: [redacted]\n  [redacted]\nuser: bob'],
    ])('masks %j', (input, expected) => {
      expect(maskLogSecrets(input)).toBe(expected)
      expect(maskLogSecrets(expected)).toBe(expected)
    })

    it.each([
      'SyntaxError: bad token:\n    at JSON.parse (<anonymous>)\n    at load (/app/a.js:1:2)',
      'config {\n  retries: [\n    1,\n    2\n  ],\n  max_tokens: {\n    chat: 100\n  }\n}',
      'token: null\n  next line',
      'auth:\n  method: api-key\n  source: env://X',
      'token: ""\n  next line',
      'expired token\n  retrying in 5s',
    ])('leaves %j alone', (input) => {
      expect(maskLogSecrets(input)).toBe(input)
    })

    it('does not go on after a string that ends in a key word', () => {
      expect(maskLogSecrets("{\n  message: 'bad password:',\n    code: 1\n}")).toContain('\n    code: 1\n}')
    })

    it('stops at a stack trace after a cut-off value', () => {
      expect(maskLogSecrets('bad body {"token":"S3CR\n    at load (/app/a.js:1:2)\n    at run (/app/b.js:3:4)'))
        .toBe('bad body {"token":"[redacted]\n    at load (/app/a.js:1:2)\n    at run (/app/b.js:3:4)')
    })

    it('gives the same result line by line with maskLogChunk', () => {
      for (const text of [`response ${inspected}\nplain`, 'password: |\n  S3CRET\n\n  S3CRET\nuser: bob']) {
        let open: number | undefined
        const lines = text.split('\n').map((line) => {
          const chunk = maskLogChunk(line, open)
          open = chunk.openIndent
          return chunk.text
        })
        expect(lines.join('\n')).toBe(maskLogSecrets(text))
        expect(open).toBeUndefined()
      }
    })
  })

  it.each([
    ['verify EncodingAESKey=abc123 ok', 'verify EncodingAESKey=[redacted] ok'],
    ["{ encodingAESKey: 'abc', encrypt_key: 'def', encryptKey: 'ghi' }", "{ encodingAESKey: '[redacted]', encrypt_key: '[redacted]', encryptKey: '[redacted]' }"],
    ['ENCODING_AES_KEY=abc', 'ENCODING_AES_KEY=[redacted]'],
    ['encrypt_key=abc123', 'encrypt_key=[redacted]'],
  ])('masks callback key %s', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it.each([
    ['run cli --token SECRET --verbose', 'run cli --token [redacted] --verbose'],
    ['spawn x --app-secret "a b" --port 80', 'spawn x --app-secret "[redacted]" --port 80'],
    ["cmd: 'x --password hunter2'", "cmd: 'x --password [redacted]'"],
    ['x --password a:S3CRET', 'x --password [redacted]'],
    ['x --token is0123', 'x --token [redacted]'],
  ])('masks flag value %s', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
    expect(maskLogSecrets(expected)).toBe(expected)
  })

  it.each([
    'use --token to sign in, --password is required',
    'usage: x --token <token> --password [value] --secret',
    'x --token --verbose',
    '--pass through all args, --sign all commits',
    'x --token-file /run/secrets/bot --no-auth now --port 80',
    '请用 --token 参数登录',
    'pnpm --filter foo --key-count 3 -- vitest',
  ])('leaves flags in %j alone', (input) => {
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
      'token: {\n'.repeat(7_000),
      'token:\n '.repeat(8_000),
      `token: [\n${'  x\n'.repeat(16_000)}`,
      '--token '.repeat(8_000),
      'token: "'.repeat(20_000),
      '--token x '.repeat(6_000),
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

// #1250 b117 review: the log masker covers the same key-independent shapes as redactSecretText,
// reads whole values, leaves prose alone and is idempotent.
const SHAPE_CASES: ReadonlyArray<readonly [string, string]> = [
  ['connect https://user:pass@host/x', 'connect https://user:[redacted]@host/x'],
  ['dsn postgres://admin:S3cr3t@db:5432/app ok', 'dsn postgres://admin:[redacted]@db:5432/app ok'],
  ['cache redis://:s3cret@localhost:6379', 'cache redis://:[redacted]@localhost:6379'],
  ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl done', 'jwt [redacted] done'],
  ['use sk-ant-abcdefghijklmn now', 'use [redacted] now'],
  ['gh ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'gh [redacted]'],
  ['aws AKIAABCDEFGHIJKLMNOP id', 'aws [redacted] id'],
  ['google AIzaSyA-abcdefghijklmnopqrstuvwxyz012345 key', 'google [redacted] key'],
  ['GET https://api.telegram.org/bot123456:ABCdefGHIjklMNOpqrSTUvwx/getMe', 'GET https://api.telegram.org/bot123456:[redacted]/getMe'],
  ['//registry.npmjs.org/:_authToken=npm_abc', '//registry.npmjs.org/:_authToken=[redacted]'],
  ['cert -----BEGIN PRIVATE KEY-----MIIEvQIBADANBg-----END PRIVATE KEY----- ok', 'cert -----BEGIN PRIVATE KEY----- [redacted] -----END PRIVATE KEY----- ok'],
  ['-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\nabcdef\n-----END RSA PRIVATE KEY-----', '-----BEGIN RSA PRIVATE KEY----- [redacted] -----END RSA PRIVATE KEY-----'],
  ['cut -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg', 'cut [redacted]'],
  ['privateKey: -----BEGIN PRIVATE KEY-----MIIE', 'privateKey: [redacted]'],
]

const VALUE_CASES: ReadonlyArray<readonly [string, string]> = [
  // M2: plain `k=v` stops only at whitespace, quotes, `, } ]`.
  ['x password=p@ss#word y', 'x password=[redacted] y'],
  ['x password=a&b y', 'x password=[redacted] y'],
  ['x password=p;w y', 'x password=[redacted] y'],
  ['x secret=a|b y', 'x secret=[redacted] y'],
  ["x password=it's y", 'x password=[redacted] y'],
  ['x token=(abc) y', 'x token=[redacted] y'],
  ['x token=<abc> y', 'x token=[redacted] y'],
  ['x token=abc,next=1', 'x token=[redacted],next=1'],
  ['{"msg":"token=abc"}', '{"msg":"token=[redacted]"}'],
  // URL queries still stop at `& # ;`.
  ['https://h/cb?token=abc&page=2#top', 'https://h/cb?token=[redacted]&page=2#top'],
  ['https://h/cb?token=abc;v=1', 'https://h/cb?token=[redacted];v=1'],
  // A pair alone on its line: the value runs to the line end (YAML, .env, prose config dumps).
  ['  db_password: my secret pass', '  db_password: [redacted]'],
  ['APP_SECRET = abc def', 'APP_SECRET = [redacted]'],
  ['export APP_SECRET=abc def', 'export APP_SECRET=[redacted]'],
  ['- password: p@ss#1', '- password: [redacted]'],
  ['password: hunter 2\nuser: bob', 'password: [redacted]\nuser: bob'],
  ['token: abc, user: bob', 'token: [redacted], user: bob'],
  ['token=abc user=bob', 'token=[redacted] user=bob'],
  // Full-width colon and Chinese key words.
  ['密码：hunter2', '密码：[redacted]'],
  ['登录 数据库密码: abc123 完成', '登录 数据库密码: [redacted] 完成'],
  ['令牌=abc123', '令牌=[redacted]'],
  ['x 私钥：abc y', 'x 私钥：[redacted] y'],
  ['x 验证码: 123456 y', 'x 验证码: [redacted] y'],
  ['x token：abc123 y', 'x token：[redacted] y'],
  // Object / array values are replaced whole.
  ['"credentials": {"user":"a","pass":"b"}', '"credentials": [redacted]'],
  ['{"auth":{"token":"x","nested":[1,{"a":"}"}]}}', '{"auth":[redacted]}'],
  ['x "password": ["a","b"] y', 'x "password": [redacted] y'],
  ["{ privateKey: { d: 'x' }, id: 1 }", '{ privateKey: [redacted], id: 1 }'],
  ['x pass: abc y', 'x pass: [redacted] y'],
  ['x passwd=abc y', 'x passwd=[redacted] y'],
  ['x private_key=abc y', 'x private_key=[redacted] y'],
]

const BEARER_CASES: ReadonlyArray<readonly [string, string]> = [
  ['got Bearer abc123def456 done', 'got Bearer [redacted] done'],
  ['got Bearer abcdefghijklmnopqrst', 'got Bearer [redacted]'],
  ['header "Bearer abc.def.ghi"', 'header "Bearer [redacted]"'],
  ['got Bearer Zm9vYmFyYmF6==', 'got Bearer [redacted]'],
]

const LEFT_ALONE: readonly string[] = [
  // M3: a bare Bearer never swallows the next key or a plain word.
  'expires_in=3600 token_type=Bearer refresh_after=60',
  'scheme=Bearer realm=api',
  'Use Bearer authentication',
  'WWW-Authenticate: Bearer realm="api"',
  'token_type: bearer',
  'max_tokens: 4096, input_tokens: 12',
  'publicKey: pk-public, secretName: bot-secret, cookie_name: sid',
  'secret_file: /run/secrets/bot, password_hash_type: bcrypt',
  'ts=2026-11-05T09:08:07Z path=/srv/app/token:12 id=123',
  'at Object.token (/srv/app/token.js:1:2)',
  'tokenizer: cl100k, bypass: on, compass: north',
  '密码错误：请重试',
  'npm_config_cache=/tmp/npm',
  'auth: {',
  'password: ********',
]

describe('maskLogSecrets — one rule set with redactSecretText', () => {
  it.each(SHAPE_CASES)('masks key-independent shape %j', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it('masks every shape redactSecretText masks', async () => {
    const { redactSecretText } = await import('../src/secret-text.js')
    for (const [input] of SHAPE_CASES) {
      expect(maskLogSecrets(input), input).toBe(redactSecretText(input))
    }
  })
})

describe('maskLogSecrets — whole values', () => {
  it.each(VALUE_CASES)('masks %j', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it.each(BEARER_CASES)('masks bare bearer credential %j', (input, expected) => {
    expect(maskLogSecrets(input)).toBe(expected)
  })

  it('keeps the key after a bare Bearer', () => {
    expect(maskLogSecrets('expires_in=3600 token_type=Bearer access_token=xyz refresh_token=rrr'))
      .toBe('expires_in=3600 token_type=Bearer access_token=[redacted] refresh_token=[redacted]')
  })

  it.each(LEFT_ALONE)('leaves %j alone', (input) => {
    expect(maskLogSecrets(input)).toBe(input)
  })

  it('classifies new key names', () => {
    for (const name of ['pass', 'passwd', 'credentials', 'private_key', 'privateKey', 'cookies', '_authToken', '密码', '数据库密码', '口令', '令牌', '密钥', '秘钥', '私钥', '验证码']) {
      expect(isSensitiveLogKey(name), name).toBe(true)
    }
    for (const name of ['token_type', 'max_tokens', 'publicKey', 'secretName', 'cookie_name', 'bypass', 'compass', 'passStatus', '密码错误', '用户名']) {
      expect(isSensitiveLogKey(name), name).toBe(false)
    }
  })
})

describe('maskLogSecrets — long values (M5)', () => {
  it('masks a bare value longer than 4096 characters to its end', () => {
    const masked = maskLogSecrets(`x token=${'v'.repeat(6_000)}TAIL next`)
    expect(masked).toBe('x token=[redacted] next')
  })

  it('masks a quoted value longer than 4096 characters to its closing quote', () => {
    expect(maskLogSecrets(`x token="${'v '.repeat(3_000)}TAIL" user=1`)).toBe('x token="[redacted]" user=1')
    expect(maskLogSecrets(`x token="${'v'.repeat(6_000)}TAIL" user=1`)).toBe('x token="[redacted]" user=1')
  })

  it('masks an unterminated quoted value to the end of the line', () => {
    expect(maskLogSecrets(`x token="${'v '.repeat(3_000)}TAIL\nnext line`)).toBe('x token="[redacted]\nnext line')
    expect(maskLogSecrets("x password='unterminated user=x")).toBe("x password='[redacted]")
  })

  it('masks an unclosed or oversized structure to the end of the line', () => {
    expect(maskLogSecrets(`x token: {"a":"${'v'.repeat(5_000)}TAIL"} after`)).toBe('x token: [redacted]')
    expect(maskLogSecrets('x token: {"a":"b", more TAIL')).toBe('x token: [redacted]')
  })

  it('masks a long cookie header to the end of the line', () => {
    expect(maskLogSecrets(`Cookie: ${'a=1; '.repeat(1_000)}LAST=z`)).toBe('Cookie: [redacted]')
  })

  it('never splits a surrogate pair', () => {
    const masked = maskLogSecrets(`x token=a${'😀'.repeat(3_000)} next`)
    expect(masked).toBe('x token=[redacted] next')
    expect(maskLogSecrets(`x note=${'😀'.repeat(3_000)}`)).toBe(`x note=${'😀'.repeat(3_000)}`)
  })
})

describe('maskLogSecrets — idempotence (M4)', () => {
  const samples = [
    ...SHAPE_CASES.map(([input]) => input),
    ...VALUE_CASES.map(([input]) => input),
    ...BEARER_CASES.map(([input]) => input),
    ...LEFT_ALONE,
    'token=abc123', 'token: abc123', 'token = "abc 123"', "password: 'hunter2'", '--token=abc123 --verbose',
    'Authorization: Bearer abc.def.ghi', 'authorization: basic Zm9vOmJhcg==', 'Authorization: Token abcdef',
    'Authorization: raw-credential', '{"Authorization":"Bearer abc.def"}', 'Proxy-Authorization: Basic Zm9vOmJhcg== x=1',
    'X-Api-Key: k-123', 'x Authorization: Bearer abc next', 'Authorization: Bearer [redacted]', 'Authorization: [redacted]',
    'token: [redacted] next', 'token=[redacted]x', '{\\"token\\":\\"abc\\",\\"user\\":\\"u\\"}', '{"token":"a\\"b","x":1}',
    'Cookie: SESSDATA=abc; bili_jct=def', '\x1b[36mtoken\x1b[39m=\x1b[33mabc123\x1b[39m done', 'token=\x1b[33mabc\x1b[39m',
    'GET https://api.example.com/v1?access_token=at-1&page=2', 'url=https://h/?secret=s-1&ts=1', 'token: `abc`',
    "x password='unterminated user=x", `x token="${'v '.repeat(3_000)}TAIL`, `Cookie: ${'a=1; '.repeat(100)}`,
    'monkey: banana42', 'token: null, password: false',
  ]

  it('masking twice equals masking once for every sample', () => {
    for (const sample of samples) {
      const once = maskLogSecrets(sample)
      expect(maskLogSecrets(once), sample).toBe(once)
    }
  })

  it('does not grow an already-masked Authorization header', () => {
    expect(maskLogSecrets('Authorization: Bearer [redacted]')).toBe('Authorization: Bearer [redacted]')
    expect(maskLogSecrets('x Authorization: Bearer [redacted] y')).toBe('x Authorization: Bearer [redacted] y')
  })
})

describe('maskLogSecrets — adversarial input stays linear', () => {
  it('handles shape and value floods quickly', () => {
    const size = 64 * 1024
    const inputs = [
      'a.'.repeat(size / 2), 'a-'.repeat(size / 2), 'sk-'.repeat(size / 3), 'a://b:'.repeat(size / 6),
      'eyJabcdefghij' + '.a'.repeat(size / 2), '-----BEGIN A-----'.repeat(size / 17),
      Array.from({ length: size / 22 }, (_, index) => `-----BEGIN A${index}-----`).join(''),
      '-----END A-----'.repeat(size / 15), 'token: ' + '['.repeat(size), 'token: {a} '.repeat(size / 11),
      'token: ' + ',a'.repeat(size / 2), 'token: ' + ' a'.repeat(size / 2), 'token: x\n'.repeat(size / 9),
      '密码：'.repeat(size / 3), 'Bearer ' + 'a'.repeat(size) + '[', 'bearer a1 '.repeat(size / 10),
      "token='x ".repeat(size / 9), 'token="x '.repeat(size / 9), 'token=\\"x '.repeat(size / 10),
      "password=it's".repeat(size / 13), '_'.repeat(size) + '=',
    ]
    for (const input of inputs) {
      const started = performance.now()
      maskLogSecrets(input)
      expect(performance.now() - started, input.slice(0, 20)).toBeLessThan(500)
    }
  })
})

describe('keyWords (linear case split, CodeQL polynomial-redos)', () => {
  const legacy = (name: string): string[] => {
    const words: string[] = []
    for (const part of name.split(/[_-]+/u)) {
      if (!part) continue
      const pieces = part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/gu) ?? [part]
      for (const piece of pieces) words.push(piece.toLowerCase())
    }
    return words
  }

  it('splits exactly like the previous regular expression', () => {
    const samples = [
      'appSecret', 'ACCESS_TOKEN', 'x-api-key', 'APIKey', 'apiKEY', 'HTTPServerURL', 'a1B2c3', 'ABC',
      'Abc', 'aB', 'AbCDeF', 'token2FA', '__private', 'X', '9', '密钥', 'a.b', 'Key9Value', 'IDs',
    ]
    const alphabet = ['A', 'a', 'B', 'b', 'Z', 'z', '0', '9', '_', '-', '.', 'É', 'é', 'K', 'ſ', '密', '１']
    let seed = 7
    for (let n = 0; n < 2000; n += 1) {
      let value = ''
      const size = n % 14
      for (let i = 0; i < size; i += 1) {
        seed = (seed * 1103515245 + 12345) % 2147483648
        value += alphabet[seed % alphabet.length]
      }
      samples.push(value)
    }
    for (const sample of samples) expect(keyWords(sample), sample).toEqual(legacy(sample))
  })

  it('handles a long upper-case run followed by a non-letter quickly', () => {
    const hostile = `${'A'.repeat(200_000)}!`
    const started = performance.now()
    expect(isSensitiveLogKey(hostile)).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})
