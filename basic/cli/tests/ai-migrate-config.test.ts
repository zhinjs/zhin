import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { aiCommand, runMigrateConfig } from '../src/commands/ai.js';
import { migrateProjectAiConfig } from '../src/libs/ai-config-migrate.js';

const tempDirs: string[] = [];

async function makeTempProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'zhin-ai-migrate-'));
  tempDirs.push(dir);
  return dir;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function captureOutput() {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    sink: {
      log: (line: string) => lines.push(line),
      error: (line: string) => errors.push(line),
    },
  };
}

afterEach(async () => {
  process.exitCode = undefined;
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const REALISTIC_LEGACY_CONFIG = `configVersion: 2
log_level: info

# Keep non-AI HTTP block intact
http:
  port: 8086
  token: \${HTTP_TOKEN}

database:
  dialect: sqlite
  filename: ./data/bot.db

plugins:
  sandbox: "@zhin.js/adapter-sandbox"
  icqq: "@zhin.js/adapter-icqq"

sandbox:
  endpoints:
    - id: sandbox-bot
      # Keep inline comment inside untouched adapter block
      owner: \${SANDBOX_OWNER}

icqq:
  endpoints:
    - id: \${ICQQ_ACCOUNT}
      password: \${ICQQ_PASSWORD}

speech:
  stt:
    provider: openai
    model: whisper-1
    host: https://api.openai.com
    apiKey: \${OPENAI_API_KEY}
  tts:
    provider: edge
    voice: zh-CN-XiaoxiaoNeural

assistant:
  enabled: true
  defaults:
    notifyOnFailure: false
  profile:
    enabled: true
    file: assistant.profile.yml
  events:
    enabled: true
    token: \${ASSISTANT_EVENTS_TOKEN}
    allowedSources:
      - home-assistant
  home:
    enabled: true
    restUrl: \${HA_URL}
    restToken: \${HA_TOKEN}
    policy:
      requireMaster: true

a2a:
  enabled: true
  path: /a2a
  token: \${A2A_TOKEN}
  mailbox:
    enabled: true
    path: /a2a/mailbox
    secret: \${A2A_MAILBOX_SECRET}
    peers:
      - actor: coder
        url: https://coder.example.com/a2a/mailbox
        token: \${CODER_A2A_TOKEN}
        timeoutMs: 15000
        authorityCeiling:
          maxTrust: trusted

ai:
  enabled: true
  externalPeers:
    - platform: icqq
      userId: "999888777"
      label: HelperBot
  venues:
    - id: dev-room
      conversation:
        platform: icqq
        sceneType: group
        sceneId: "12345"
      members:
        - agent: zhin
          botEndpoint: "1689919782"
  memory:
    enabled: true
    semantic:
      enabled: true
      autoConsolidate: false
  mcpServers:
    - name: github
      transport: streamable-http
      url: \${GITHUB_MCP_URL}
      headers:
        Authorization: Bearer \${GITHUB_MCP_TOKEN}
  githubMcp:
    enabled: true
    token: \${GITHUB_PAT}
  agents:
    zhin:
      mcpServers:
        - github
  agent:
    persona: You are a helpful assistant.
    toneAwareness: true
    execSecurity: allowlist
    execPreset: readonly
    execApprovalMode: auto
    maxSkills: 10
    deferredToolMaxResults: 8
    maxIterations: 20
    compaction:
      enabled: true
      thresholdRatio: 0.7
  trigger:
    prefixes:
      - "ai:"
    respondToAt: true
    respondToPrivate: true
    ambient:
      conversations:
        - "*"
      minConfidence: 0.85
      quietMs: 4000
      cooldownMs: 120000
      maxPerHour: 3
      conversationWindowMs: 180000
      judgeIntervalMs: 30000
      mode: active
`;

const REALISTIC_AI_PLAN = `version: 1
services:
  deepseek:
    driver: deepseek
    models:
      deepseek-chat:
        id: deepseek-chat
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
      deepseek-reasoner:
        id: deepseek-reasoner
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
        thinking: true
  openai:
    driver: openai
    options:
      baseUrl: \${OPENAI_BASE_URL}
    models:
      gpt-4o:
        id: gpt-4o
        kinds: [language]
        protocol: openai-chat
        input: [text, image]
        streaming: true
        toolCalling: true
      gpt-image-1:
        id: gpt-image-1
        kinds: [image]
        protocol: openai-image
  ollama:
    driver: ollama
    options:
      baseUrl: http://127.0.0.1:11434
    models:
      qwen3:8b:
        id: qwen3:8b
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
accounts:
  deepseek-main:
    service: deepseek
    auth:
      method: api-key
      source: env://DEEPSEEK_API_KEY
  openai-main:
    service: openai
    auth:
      method: api-key
      source: env://OPENAI_API_KEY
  ollama-local:
    service: ollama
    auth:
      method: none
profiles:
  chat-primary:
    account: deepseek-main
    model: deepseek-chat
    parameters:
      temperature: 0.7
  chat-fallback:
    account: openai-main
    model: gpt-4o
  fast-local:
    account: ollama-local
    model: qwen3:8b
  vision-primary:
    account: openai-main
    model: gpt-4o
  image-primary:
    account: openai-main
    model: gpt-image-1
  researcher-model:
    account: deepseek-main
    model: deepseek-reasoner
purposes:
  chat:
    profile: chat-primary
    fallbacks: [chat-fallback]
  summary: fast-local
  ambient:
    profile: fast-local
    minConfidence: 0.85
    mode: active
    timeoutMs: 3000
  perception:
    profile: vision-primary
  image: image-primary
  agents:
    researcher: researcher-model
  adapters:
    qq:
      chat:
        profile: chat-fallback
`;

describe('zhin ai migrate-config', () => {
  it('registers migrate-config under zhin ai with --write, --json, and --output options', () => {
    const cmd = aiCommand.commands.find((c) => c.name() === 'migrate-config');
    expect(cmd).toBeDefined();
    const longs = cmd!.options.map((o) => o.long);
    expect(longs).toEqual(expect.arrayContaining(['--write', '--json', '--output', '--cwd']));
  });

  it('dry-run migrates realistic zhin.config.yml + ai.plan.yml into orthogonal Layer 1/2 config without leaking env vars', async () => {
    const root = await makeTempProject();
    await writeFile(join(root, 'zhin.config.yml'), REALISTIC_LEGACY_CONFIG, 'utf8');
    await writeFile(join(root, 'ai.plan.yml'), REALISTIC_AI_PLAN, 'utf8');

    const prevDeepseek = process.env.DEEPSEEK_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    process.env.DEEPSEEK_API_KEY = 'sk-super-secret-must-not-leak';
    process.env.OPENAI_API_KEY = 'sk-openai-secret-must-not-leak';

    try {
      const result = await migrateProjectAiConfig(root);

      expect(result.hasConfig).toBe(true);
      expect(result.backupPath).toBeUndefined();
      expect(result.summary.movedFiles).toEqual([]);
      expect(result.summary.afterLeafCount).toBeLessThan(result.summary.beforeLeafCount);
      expect(result.summary.deprecations.length).toBeGreaterThan(0);

      // Dry-run does not mutate files on disk
      expect(await readFile(join(root, 'zhin.config.yml'), 'utf8')).toBe(REALISTIC_LEGACY_CONFIG);
      expect(await exists(join(root, 'zhin.config.yml.bak'))).toBe(false);
      expect(await exists(join(root, 'ai.plan.yml'))).toBe(true);

      // Never resolve or leak secrets; keep ${ENV_VAR} placeholders intact
      expect(result.migratedYaml).not.toContain('sk-super-secret-must-not-leak');
      expect(result.migratedYaml).not.toContain('sk-openai-secret-must-not-leak');
      for (const placeholder of [
        '${HTTP_TOKEN}',
        '${SANDBOX_OWNER}',
        '${ICQQ_ACCOUNT}',
        '${ICQQ_PASSWORD}',
        '${DEEPSEEK_API_KEY}',
        '${OPENAI_API_KEY}',
        '${OPENAI_BASE_URL}',
        '${A2A_TOKEN}',
        '${CODER_A2A_TOKEN}',
        '${ASSISTANT_EVENTS_TOKEN}',
        '${HA_URL}',
        '${HA_TOKEN}',
        '${GITHUB_MCP_URL}',
        '${GITHUB_MCP_TOKEN}',
        '${GITHUB_PAT}',
      ]) {
        expect(result.migratedYaml).toContain(placeholder);
      }

      // Untouched non-AI comments & blocks survive verbatim
      expect(result.migratedYaml).toContain('# Keep non-AI HTTP block intact');
      expect(result.migratedYaml).toContain('# Keep inline comment inside untouched adapter block');

      const parsed = parseYaml(result.migratedYaml) as Record<string, any>;
      expect(parsed.speech).toBeUndefined();
      expect(parsed.assistant).toBeUndefined();

      // Non-AI top-level blocks untouched
      expect(parsed.configVersion).toBe(2);
      expect(parsed.plugins).toEqual({
        sandbox: '@zhin.js/adapter-sandbox',
        icqq: '@zhin.js/adapter-icqq',
      });
      expect(parsed.database).toEqual({ dialect: 'sqlite', filename: './data/bot.db' });
      expect(parsed.icqq.endpoints).toEqual([
        { id: '${ICQQ_ACCOUNT}', password: '${ICQQ_PASSWORD}' },
      ]);

      // Cleanly separated ai.imPeers vs a2a.peers
      expect(parsed.ai.externalPeers).toBeUndefined();
      expect(parsed.ai.imPeers).toEqual([
        { platform: 'icqq', userId: '999888777', label: 'HelperBot' },
      ]);
      expect(parsed.a2a.mailbox).toBeUndefined();
      expect(parsed.a2a.peers).toEqual([
        {
          id: 'coder',
          url: 'https://coder.example.com/a2a/mailbox',
          auth: { type: 'bearer', token: '${CODER_A2A_TOKEN}' },
          authorityCeiling: { maxTrust: 'trusted' },
          timeoutMs: 15000,
        },
      ]);

      // Orthogonal Layer 1/2 ai structure
      expect(parsed.ai.providers).toEqual({
        deepseek: {
          protocol: 'deepseek',
          apiKey: '${DEEPSEEK_API_KEY}',
          account: 'deepseek-main',
          models: ['deepseek-chat', 'deepseek-reasoner'],
        },
        openai: {
          protocol: 'openai-chat',
          apiKey: '${OPENAI_API_KEY}',
          account: 'openai-main',
          baseUrl: '${OPENAI_BASE_URL}',
          models: ['gpt-4o', 'gpt-image-1'],
        },
        ollama: {
          protocol: 'ollama',
          account: 'ollama-local',
          baseUrl: 'http://127.0.0.1:11434',
          models: ['qwen3:8b'],
        },
      });
      expect(parsed.ai.models).toEqual({
        chat: ['deepseek/deepseek-chat', 'openai/gpt-4o'],
        fast: ['ollama/qwen3:8b'],
        vision: ['openai/gpt-4o'],
        image: ['openai/gpt-image-1'],
        voice: ['openai/whisper-1', 'edge/zh-CN-XiaoxiaoNeural'],
        overrides: {
          agents: { researcher: ['deepseek/deepseek-reasoner'] },
          adapters: { qq: ['openai/gpt-4o'] },
          parameters: { 'deepseek/deepseek-chat': { temperature: 0.7 } },
        },
      });
      expect(parsed.ai.persona).toEqual({
        instructions: 'You are a helpful assistant.',
      });
      expect(parsed.ai.triggers).toEqual({
        ambient: 'subtle',
      });
      expect(parsed.ai.memory).toEqual({ mode: 'full' });
      expect(parsed.ai.security).toEqual({
        profile: 'balanced',
        approval: 'auto',
      });
      expect(parsed.ai.venues).toHaveLength(1);
      expect(parsed.ai.mcp).toEqual([
        {
          name: 'github',
          transport: 'streamable-http',
          url: '${GITHUB_MCP_URL}',
          headers: { Authorization: 'Bearer ${GITHUB_MCP_TOKEN}' },
          agents: ['zhin'],
        },
      ]);
      expect(parsed.ai.advanced).toMatchObject({
        budget: { maxIterations: 20 },
        queue: { triggerPrefixes: ['ai:'], respondToPrivate: true },
        context: {
          toneAwareness: true,
          compaction: { enabled: true, thresholdRatio: 0.7 },
          semanticAutoConsolidate: false,
        },
        githubMcp: { enabled: true, token: '${GITHUB_PAT}' },
        speech: {
          stt: { host: 'https://api.openai.com', apiKey: '${OPENAI_API_KEY}' },
        },
        assistant: {
          enabled: true,
          events: { enabled: true, token: '${ASSISTANT_EVENTS_TOKEN}', allowedSources: ['home-assistant'] },
          home: { enabled: true, restUrl: '${HA_URL}', restToken: '${HA_TOKEN}', policy: { requireMaster: true } },
        },
      });
    } finally {
      if (prevDeepseek === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevDeepseek;
      if (prevOpenai === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenai;
    }
  });

  it('maps numeric ambient thresholds, shadow mode, and security profiles cleanly', async () => {
    const root = await makeTempProject();
    await writeFile(
      join(root, 'zhin.config.yml'),
      `ai:
  providers:
    qwen:
      sdk: openai-compatible
      baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
      apiKey: \${DASHSCOPE_API_KEY}
      defaultModel: qwen-plus
      imageGeneration:
        defaultModel: wanx-v1
        watermarkEnabled: false
  defaultProvider: qwen
  agent:
    execSecurity: full
    execApprovalMode: ask
  trigger:
    ambient:
      conversations: ["icqq:12345"]
      minConfidence: 0.5
`,
      'utf8',
    );

    const activeRes = await migrateProjectAiConfig(root);
    const activeParsed = parseYaml(activeRes.migratedYaml) as Record<string, any>;
    expect(activeParsed.ai.providers.qwen.protocol).toBe('openai-compatible');
    expect(activeParsed.ai.models.chat).toEqual(['qwen/qwen-plus']);
    expect(activeParsed.ai.models.image).toEqual(['qwen/wanx-v1']);
    expect(activeParsed.ai.triggers.ambient).toBe('active');
    expect(activeParsed.ai.security).toEqual({ profile: 'developer', approval: 'ask' });

    await writeFile(
      join(root, 'zhin.config.yml'),
      `ai:
  agent:
    execSecurity: deny
    execApprovalMode: bypass
  trigger:
    ambient:
      conversations: ["*"]
      mode: shadow
`,
      'utf8',
    );
    const shadowRes = await migrateProjectAiConfig(root);
    const shadowParsed = parseYaml(shadowRes.migratedYaml) as Record<string, any>;
    expect(shadowParsed.ai.triggers.ambient).toBe('off');
    expect(shadowParsed.ai.security).toEqual({ profile: 'strict', approval: 'auto' });
  });

  it('--write creates zhin.config.yml.bak, updates zhin.config.yml, archives ai.plan.yml, and is idempotent', async () => {
    const root = await makeTempProject();
    await writeFile(join(root, 'zhin.config.yml'), REALISTIC_LEGACY_CONFIG, 'utf8');
    await writeFile(join(root, 'ai.plan.yml'), REALISTIC_AI_PLAN, 'utf8');

    const out = captureOutput();
    const ok = await runMigrateConfig({ cwd: root, write: true, output: out.sink });
    expect(ok).toBe(true);
    expect(process.exitCode).toBeUndefined();

    const backupsDir = join(root, '.zhin', 'backups');
    const backupFiles = await readdir(backupsDir);
    const configBackupName = backupFiles.find((name) => name.startsWith('zhin.config.yml.') && name.endsWith('.bak'));
    expect(configBackupName).toBeDefined();
    const backupPath = join(backupsDir, configBackupName!);
    expect(await exists(backupPath)).toBe(true);
    expect((await stat(backupPath)).mode & 0o777).toBe(0o600);
    expect(await readFile(backupPath, 'utf8')).toBe(REALISTIC_LEGACY_CONFIG);

    expect(await exists(join(root, 'zhin.config.yml.bak'))).toBe(false);
    expect(await exists(join(root, 'ai.plan.yml'))).toBe(false);
    expect(await exists(join(root, '.zhin', 'backups', 'ai.plan.yml'))).toBe(true);

    const updatedYaml = await readFile(join(root, 'zhin.config.yml'), 'utf8');
    const updated = parseYaml(updatedYaml) as Record<string, any>;
    expect(updated.ai.imPeers).toHaveLength(1);
    expect(updated.a2a.peers).toHaveLength(1);
    expect(updated.ai.providers.deepseek.apiKey).toBe('${DEEPSEEK_API_KEY}');
    expect(out.lines.join('\n')).toContain('.zhin/backups/zhin.config.yml.');

    // Second run on migrated config is a clean idempotent no-op
    const second = await migrateProjectAiConfig(root);
    expect(second.summary.deprecations).toEqual([]);
    expect(second.summary.movedFiles).toEqual([]);
    expect(second.migratedYaml).toBe(updatedYaml);
  });

  it('supports --json and --output <file> without mutating original zhin.config.yml', async () => {
    const root = await makeTempProject();
    await writeFile(join(root, 'zhin.config.yml'), REALISTIC_LEGACY_CONFIG, 'utf8');
    await writeFile(join(root, 'ai.plan.yml'), REALISTIC_AI_PLAN, 'utf8');

    const out = captureOutput();
    const ok = await runMigrateConfig({
      cwd: root,
      json: true,
      outputFile: 'preview/migrated.yml',
      output: out.sink,
    });
    expect(ok).toBe(true);
    expect(process.exitCode).toBeUndefined();

    const report = JSON.parse(out.lines.join('\n')) as Record<string, any>;
    expect(report.mode).toBe('dry-run');
    expect(report.outputPath).toBe(join(root, 'preview', 'migrated.yml'));
    expect(report.backupPath).toBeUndefined();
    expect(report.summary.afterLeafCount).toBeLessThan(report.summary.beforeLeafCount);

    const writtenPreview = await readFile(join(root, 'preview', 'migrated.yml'), 'utf8');
    expect(writtenPreview).toBe(report.migratedYaml);
    expect(await readFile(join(root, 'zhin.config.yml'), 'utf8')).toBe(REALISTIC_LEGACY_CONFIG);
  });

  it('handles missing, empty, and minimal configs gracefully', async () => {
    // 1. Completely missing config directory files
    const missingRoot = await makeTempProject();
    const missingRes = await migrateProjectAiConfig(missingRoot, { write: true });
    expect(missingRes.hasConfig).toBe(false);
    expect(missingRes.migratedYaml).toBe('{}\n');
    expect(missingRes.summary).toEqual({
      beforeLeafCount: 0,
      afterLeafCount: 0,
      deprecations: [],
      movedFiles: [],
    });
    expect(await exists(join(missingRoot, 'zhin.config.yml'))).toBe(false);
    expect(await exists(join(missingRoot, 'zhin.config.yml.bak'))).toBe(false);

    const missingOut = captureOutput();
    expect(await runMigrateConfig({ cwd: missingRoot, output: missingOut.sink })).toBe(true);
    expect(missingOut.lines.join('\n')).toContain('未找到');
    expect(process.exitCode).toBeUndefined();

    // 2. Empty zhin.config.yml
    const emptyRoot = await makeTempProject();
    await writeFile(join(emptyRoot, 'zhin.config.yml'), '# empty config\n', 'utf8');
    const emptyRes = await migrateProjectAiConfig(emptyRoot);
    expect(emptyRes.hasConfig).toBe(true);
    expect(emptyRes.summary.beforeLeafCount).toBe(0);
    expect(emptyRes.summary.afterLeafCount).toBe(0);

    // 3. Minimal non-AI config
    const minimalRoot = await makeTempProject();
    const minimalYaml = `configVersion: 2
plugins:
  sandbox: "@zhin.js/adapter-sandbox"
`;
    await writeFile(join(minimalRoot, 'zhin.config.yml'), minimalYaml, 'utf8');
    const minimalRes = await migrateProjectAiConfig(minimalRoot, { write: true });
    expect(minimalRes.migratedYaml).toBe(minimalYaml);
    expect(minimalRes.summary.beforeLeafCount).toBe(minimalRes.summary.afterLeafCount);
    expect(minimalRes.summary.deprecations).toEqual([]);
    expect(minimalRes.backupPath).toBeUndefined();

    // 4. ai.plan.yml only (no zhin.config.yml)
    const planOnlyRoot = await makeTempProject();
    await writeFile(join(planOnlyRoot, 'ai.plan.yml'), REALISTIC_AI_PLAN, 'utf8');
    const planOnlyOut = captureOutput();
    expect(await runMigrateConfig({ cwd: planOnlyRoot, write: true, output: planOnlyOut.sink })).toBe(true);
    expect(await exists(join(planOnlyRoot, 'zhin.config.yml'))).toBe(true);
    expect(await exists(join(planOnlyRoot, 'zhin.config.yml.bak'))).toBe(false);
    expect(await exists(join(planOnlyRoot, '.zhin', 'backups', 'ai.plan.yml'))).toBe(true);
    const createdConfig = parseYaml(await readFile(join(planOnlyRoot, 'zhin.config.yml'), 'utf8')) as Record<string, any>;
    expect(createdConfig.ai.providers.deepseek.apiKey).toBe('${DEEPSEEK_API_KEY}');
    expect(createdConfig.ai.models.chat).toEqual(['deepseek/deepseek-chat', 'openai/gpt-4o']);
  });

  it('reports YAML parse failures cleanly with non-zero exit code', async () => {
    const badRoot = await makeTempProject();
    await writeFile(join(badRoot, 'zhin.config.yml'), 'ai:\n  broken: [unclosed\n', 'utf8');
    const out = captureOutput();
    const ok = await runMigrateConfig({ cwd: badRoot, output: out.sink });
    expect(ok).toBe(false);
    expect(process.exitCode).toBe(1);
    expect(out.errors.join('\n')).toContain('AI 配置迁移失败');
  });

  it('enforces execSecurity deny precedence, separates allowedTools, migrates a2a.mailbox.secret, writes 0600 --output, and uses collision-safe backups', async () => {
    const root = await makeTempProject();
    await writeFile(
      join(root, 'zhin.config.yml'),
      `a2a:
  enabled: true
  mailbox:
    enabled: true
    secret: \${MIGRATED_A2A_SECRET}
ai:
  agent:
    execSecurity: deny
    masterShell: isolated
    execPreset: development
    execAllowlist:
      - ^git status
    allowedTools:
      - read_file
`,
      'utf8',
    );

    const previewPath = join(root, 'out', 'preview.yml');
    const out = captureOutput();
    expect(await runMigrateConfig({ cwd: root, outputFile: previewPath, output: out.sink })).toBe(true);
    expect((await stat(previewPath)).mode & 0o777).toBe(0o600);

    const parsedPreview = parseYaml(await readFile(previewPath, 'utf8')) as Record<string, any>;
    expect(parsedPreview.ai.security).toEqual({
      profile: 'strict',
      allow: ['^git status'],
      allowedTools: ['read_file'],
    });
    expect(parsedPreview.a2a.token).toBe('${MIGRATED_A2A_SECRET}');

    const firstWrite = await migrateProjectAiConfig(root, { write: true });
    expect(firstWrite.backupPath).toBeDefined();
    expect((await stat(firstWrite.backupPath!)).mode & 0o777).toBe(0o600);

    // Mutate config and run --write again to ensure collision-safe second backup is distinct
    await writeFile(
      join(root, 'zhin.config.yml'),
      `ai:\n  allowedTools:\n    - weather\n`,
      'utf8',
    );
    const secondWrite = await migrateProjectAiConfig(root, { write: true });
    expect(secondWrite.backupPath).toBeDefined();
    expect(secondWrite.backupPath).not.toBe(firstWrite.backupPath);
    expect(await exists(firstWrite.backupPath!)).toBe(true);
    expect(await exists(secondWrite.backupPath!)).toBe(true);
  });
});
