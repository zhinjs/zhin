#!/usr/bin/env node
/**
 * 新人上手冒烟：用 npm 上已发布的 create-zhin-app 走一遍快速开始
 * （docs/getting-started/index.md），不读本仓库源码，也不需要私有源令牌。
 *
 * 创建项目 → zhin start → 创建所有者 → Sandbox 发 /hello → 改代码热重载 → stop 后再 start。
 * 本仓库候选包的同类检查见 check-created-project.mjs；这里只看用户此刻真正装到的版本。
 *
 * 用法：node scripts/newcomer-smoke.mjs [--version=latest] [--json=结果文件] [--soak-minutes=300]
 *
 * --soak-minutes 在走完上面的流程后继续收发消息这么多分钟，每分钟记一次网关和实例的常驻内存，
 * 内存持续上涨、有消息没回或进程被重启都算失败。只支持 Linux 和 macOS。
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const GREETING = '你好！欢迎使用 Zhin.js！';
const RELOADED_GREETING = 'newcomer-smoke 热重载生效';
const OWNER = { username: 'owner', password: `Smoke-${randomBytes(12).toString('hex')}` };
/** 清单门槛：创建项目到收到第一条回复不超过 10 分钟。 */
const FIRST_REPLY_BUDGET_MS = 10 * 60_000;
/** 长时间运行时，预热后允许每个进程再涨多少常驻内存。 */
const SOAK_GROWTH_LIMIT_MB = 40;

const options = { version: 'latest', json: undefined, 'soak-minutes': '0' };
for (const argument of process.argv.slice(2)) {
  const match = /^--(version|json|soak-minutes)=(.+)$/u.exec(argument);
  if (!match) throw new Error(`未知参数 ${argument}；可用 --version=<npm 版本或 tag>、--json=<文件>、--soak-minutes=<分钟>`);
  options[match[1]] = match[2];
}
if (!/^[\w.-]+$/u.test(options.version)) throw new Error(`版本号不合法：${options.version}`);

const windows = process.platform === 'win32';
const soakMinutes = Number(options['soak-minutes']);
if (!Number.isInteger(soakMinutes) || soakMinutes < 0) throw new Error(`--soak-minutes 必须是非负整数：${options['soak-minutes']}`);
if (soakMinutes > 0 && windows) throw new Error('--soak-minutes 不支持 Windows');
// Windows 的 TEMP 常是 8.3 短路径（C:\Users\RUNNER~1\…），新人不会在那里建项目，这里展开成真实路径。
const root = realpathSync.native(await mkdtemp(path.join(tmpdir(), 'zhin-newcomer-')));
const project = path.join(root, 'my-bot');
const env = { ...process.env, NO_COLOR: '1' };
const steps = [];
const memorySamples = [];
let port;
let session;
let current;

/** 超时时连同孙进程（npm → create-zhin → pnpm）一起结束，否则它们会继续写临时目录。 */
function killTree(child) {
  if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已经退出 */ }
  }
  child.stdout.destroy();
  child.stderr.destroy();
}

// 子进程在自己的进程组里，收不到终端的 Ctrl+C，要由这里转告；已启动的网关也一并停掉。
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => {
    if (current && current.exitCode === null && current.signalCode === null) killTree(current);
    const cli = path.join(project, 'node_modules/@zhin.js/cli/bin/zhin.js');
    if (existsSync(cli)) spawnSync(process.execPath, [cli, 'stop'], { cwd: project, stdio: 'ignore', timeout: 30_000 });
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 尽力清理 */ }
    process.exit(code);
  });
}

/** 运行一条命令；退出码非 0 或超时时抛出，并带上输出末尾。 */
function run(command, args, { cwd = project, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    // Windows 上的 npm 是 .cmd，只能经 shell 启动；参数都是本文件里的固定值或已校验的版本号。
    const useShell = windows && command !== process.execPath;
    const child = useShell
      ? spawn([command, ...args].join(' '), { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(command, args, { cwd, env, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    current = child;
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => { output += chunk; });
    }
    const label = `${path.basename(command)} ${args.join(' ')}`;
    const timer = setTimeout(() => {
      killTree(child);
      reject(new Error(`${label} 超过 ${timeoutMs / 1000} 秒未结束\n${output.slice(-4000)}`));
    }, timeoutMs);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    // 后台网关可能继承管道，所以等 exit 而不是 close。
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`${label} 退出码 ${code}\n${output.slice(-4000)}`));
    });
  });
}

const zhin = (...args) => run(process.execPath, [path.join(project, 'node_modules/@zhin.js/cli/bin/zhin.js'), ...args], { timeoutMs: 120_000 });

async function waitFor(label, probe, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`等待「${label}」超时${lastError ? `：${lastError.message}` : ''}`);
}

async function api(pathname, { token, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
}

async function login() {
  const response = await api('/auth/login', { body: OWNER });
  if (response.status !== 200) throw new Error(`登录失败：HTTP ${response.status} ${JSON.stringify(response.body)}`);
  return response.body.data.token;
}

function frameText(frame) {
  if (typeof frame.content === 'string') return frame.content;
  if (!Array.isArray(frame.content)) return '';
  return frame.content.map((segment) => segment?.data?.text ?? '').join('');
}

/** 在 Sandbox 发一条消息，返回包含 expected 的回复耗时。 */
function sandboxReply(text, expected, timeoutMs = 3_000, user = 'newcomer') {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/sandbox`, { headers: { authorization: `Bearer ${session}` } });
    const received = [];
    const startedAt = Date.now();
    const finish = (error) => {
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(Date.now() - startedAt);
    };
    const timer = setTimeout(() => finish(new Error(`发送 ${text} 后 ${timeoutMs / 1000} 秒内没有收到「${expected}」，收到：${received.join(' | ')}`)), timeoutMs);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'private', id: user, senderId: user, text })));
    socket.addEventListener('error', () => finish(new Error('Sandbox WebSocket 连接失败')));
    socket.addEventListener('message', (event) => {
      let frame;
      try { frame = JSON.parse(String(event.data)); } catch { return; }
      if (frame.direction === 'inbound') return;
      received.push(frameText(frame));
      if (frameText(frame).includes(expected)) finish();
    });
  });
}

const runningInstance = () => waitFor('实例运行', async () => {
  const status = JSON.parse(await zhin('status', '--json'));
  return status.gateway?.running && status.instance?.state === 'running' ? status : undefined;
}, 90_000);

/** 进程常驻内存，单位 MB。 */
function residentMb(pid) {
  const result = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' });
  const kilobytes = Number(result.stdout.trim());
  if (result.status !== 0 || !kilobytes) throw new Error(`读不到进程 ${pid} 的内存，进程可能已经退出`);
  return kilobytes / 1024;
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/** 每 2 秒一条消息，200 个用户轮流发；每分钟采一次内存。 */
async function soak(minutes) {
  const { gateway, instance } = await runningInstance();
  const deadline = Date.now() + minutes * 60_000;
  let nextSample = Date.now();
  let sent = 0;
  let missed = 0;
  let lastMiss = '';
  while (Date.now() < deadline) {
    if (Date.now() >= nextSample) {
      const sample = { minute: Math.round((Date.now() - deadline) / 60_000) + minutes, gatewayMb: residentMb(gateway.pid), instanceMb: residentMb(instance.pid), sent, missed };
      memorySamples.push(sample);
      if (sample.minute % 10 === 0) console.log(`  第 ${sample.minute} 分钟：网关 ${sample.gatewayMb.toFixed(0)}MB，实例 ${sample.instanceMb.toFixed(0)}MB，已发 ${sent} 条`);
      nextSample += 60_000;
    }
    sent += 1;
    try {
      await sandboxReply('/hello', RELOADED_GREETING, 10_000, `soak-${sent % 200}`);
    } catch (error) {
      missed += 1;
      lastMiss = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  const after = await runningInstance();
  if (after.instance.pid !== instance.pid || after.gateway.pid !== gateway.pid) throw new Error('测试期间网关或实例被重启过');
  const problems = missed > 0 ? [`${sent} 条消息里有 ${missed} 条没有按时回复，最后一次：${lastMiss}`] : [];
  // 前四分之一算预热。之后的第一段和最后一段取中位数相比，避免被单次垃圾回收的时机左右。
  const quarter = Math.floor(memorySamples.length / 4);
  const summary = quarter < 1 ? ['时间太短，不判断内存趋势'] : [];
  for (const [label, key] of quarter < 1 ? [] : [['网关', 'gatewayMb'], ['实例', 'instanceMb']]) {
    const early = median(memorySamples.slice(quarter, quarter * 2).map((sample) => sample[key]));
    const late = median(memorySamples.slice(-quarter).map((sample) => sample[key]));
    summary.push(`${label} ${early.toFixed(0)}MB 到 ${late.toFixed(0)}MB`);
    if (late - early > SOAK_GROWTH_LIMIT_MB) problems.push(`${label}内存上涨超过允许的 ${SOAK_GROWTH_LIMIT_MB}MB`);
  }
  if (problems.length > 0) throw new Error(`${problems.join('；')}（内存：${summary.join('，')}）`);
  return `发 ${sent} 条全部回复，${summary.join('，')}`;
}

async function step(name, action) {
  const startedAt = Date.now();
  try {
    const detail = await action();
    steps.push({ name, ok: true, ms: Date.now() - startedAt, ...(detail ? { detail } : {}) });
    console.log(`✓ ${name}（${((Date.now() - startedAt) / 1000).toFixed(1)} 秒${detail ? `，${detail}` : ''}）`);
  } catch (error) {
    steps.push({ name, ok: false, ms: Date.now() - startedAt, detail: String(error.message) });
    console.error(`✗ ${name}\n${error.message}`);
    throw error;
  }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: free } = server.address();
      server.close(() => resolve(free));
    });
  });
}

let failed = false;
const begin = Date.now();
try {
  await step('创建项目', async () => {
    const output = await run('npm', ['create', '--yes', `zhin-app@${options.version}`, 'my-bot', '--', '-y'], { cwd: root, timeoutMs: 600_000 });
    if (/unmet peer|Issues with peer dependencies/iu.test(output)) throw new Error(`安装时出现 peer 依赖告警\n${output.slice(-4000)}`);
    const manifest = JSON.parse(await readFile(path.join(project, 'node_modules/zhin.js/package.json'), 'utf8'));
    // 本机可能已有别的 Bot 占着默认端口，换一个空闲端口再启动。
    port = await freePort();
    const configPath = path.join(project, 'zhin.config.yml');
    const config = await readFile(configPath, 'utf8');
    if (!/^ {2}port: \d+$/mu.test(config)) throw new Error('zhin.config.yml 里没有 http.port');
    await writeFile(configPath, config.replace(/^ {2}port: \d+$/mu, `  port: ${port}`));
    return `zhin.js ${manifest.version}`;
  });
  await step('zhin start 后台启动', async () => {
    await zhin('start', '--watch', 'source', 'config');
    await runningInstance();
  });
  await step('创建所有者，初始化令牌随即失效', async () => {
    const token = /^HTTP_TOKEN=(.+)$/mu.exec(await readFile(path.join(project, '.env'), 'utf8'))?.[1].trim();
    if (!token) throw new Error('.env 里没有 HTTP_TOKEN');
    const created = await api('/auth/setup', { token, body: { ...OWNER, displayName: 'Owner' } });
    if (created.status !== 201) throw new Error(`创建所有者失败：HTTP ${created.status} ${JSON.stringify(created.body)}`);
    if ((await api('/system/status', { token })).status !== 401) throw new Error('初始化令牌在创建所有者后仍然有效');
    session = await login();
  });
  await step('Sandbox 发 /hello 收到回复', async () => {
    const ms = await waitFor('首条回复', () => sandboxReply('/hello', GREETING));
    const total = Date.now() - begin;
    if (total > FIRST_REPLY_BUDGET_MS) throw new Error(`从创建项目到首条回复用了 ${Math.round(total / 1000)} 秒，超过 10 分钟`);
    return `回复 ${ms} 毫秒，从创建项目算起 ${Math.round(total / 1000)} 秒`;
  });
  await step('改命令代码，热重载生效', async () => {
    const before = await runningInstance();
    const file = path.join(project, 'commands/hello/index.ts');
    const source = await readFile(file, 'utf8');
    if (!source.includes(GREETING)) throw new Error(`commands/hello/index.ts 里没有「${GREETING}」`);
    await writeFile(file, source.replace(GREETING, RELOADED_GREETING));
    await waitFor('新文案', () => sandboxReply('/hello', RELOADED_GREETING));
    if ((await runningInstance()).instance.pid !== before.instance.pid) throw new Error('实例进程被重启了，不是热重载');
  });
  await step('stop 后再 start，账号和改动都在', async () => {
    await zhin('stop');
    await zhin('start');
    await runningInstance();
    session = await login();
    await waitFor('重启后的回复', () => sandboxReply('/hello', RELOADED_GREETING));
  });
  if (soakMinutes > 0) await step(`连续收发 ${soakMinutes} 分钟，内存不持续上涨`, () => soak(soakMinutes));
} catch {
  failed = true;
  for (const log of ['gateway.log', 'instance.log']) {
    const text = await readFile(path.join(project, '.zhin/logs', log), 'utf8').catch(() => '');
    if (text) console.error(`--- ${log} ---\n${text.slice(-4000)}`);
  }
} finally {
  await zhin('stop').catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch((error) => console.warn(`临时目录没删干净：${error.message}`));
}
if (options.json) {
  await writeFile(options.json, `${JSON.stringify({ platform: process.platform, node: process.version, ok: !failed, steps, ...(memorySamples.length ? { memorySamples } : {}) }, null, 2)}\n`);
}
process.exitCode = failed ? 1 : 0;
