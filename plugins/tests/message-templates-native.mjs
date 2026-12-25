// Native loop for message-templates.test.ts: real official plugins next to a root plugin that keeps templates on.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeClock, FakeDatabaseRootHost, FakeScheduleRootHost, PluginTestKit } from '../../packages/toolkit/testing/src/index.ts';
import { databaseHostToken, databaseRootHostToken, PluginDatabaseHost, PluginScheduleHost, rootPluginId, scheduleHostToken, scheduleRootHostToken } from '../../packages/im/kernel/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const linkType = process.platform === 'win32' ? 'junction' : 'dir';
const project = await mkdtemp(join(tmpdir(), 'zhin-message-templates-'));
const put = async (path, content) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content); };
let kit;
try {
  await mkdir(join(project, 'node_modules/@zhin.js'), { recursive: true });
  for (const name of ['adapter', 'command', 'component', 'middleware', 'handler', 'kernel', 'core', 'permission', 'im', 'runtime', 'tool', 'skill']) {
    await symlink(join(repo, 'packages/im', name), join(project, 'node_modules/@zhin.js', name), linkType);
  }
  await symlink(join(repo, 'packages/im/zhin'), join(project, 'node_modules/zhin.js'), linkType);
  for (const name of ['ledger', 'repeater']) {
    const source = join(repo, 'plugins/utils', name);
    const target = join(project, 'plugins', name);
    await cp(source, target, { recursive: true,
      filter: path => !['node_modules', 'lib', '.zhin', 'tests'].includes(path.split(/[\\/]/u).at(-1)) });
    await symlink(await realpath(join(source, 'node_modules')), join(target, 'node_modules'), linkType);
  }
  await put(join(project, 'package.json'), JSON.stringify({ name: '@test/message-templates', type: 'module',
    dependencies: { 'zhin.js': '*', '@zhin.js/command': '*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' } }));
  await put(join(project, 'plugin.ts'), "import { definePlugin } from 'zhin.js'; export default definePlugin({ name: 'message-templates' });");
  await put(join(project, 'commands/authored/index.ts'),
    "import { defineCommand } from 'zhin.js/command'; export default defineCommand({ execute: () => 'sum ${1+1}' });");
  await put(join(project, 'commands/refuse/index.ts'),
    "import { defineCommand, UserFacingError } from 'zhin.js/command';\n"
    + "export default defineCommand({ params: { value: { type: 'text' } }, execute: ({ params }) => { throw new UserFacingError(`refused ${params.value}`); } });");

  await put(join(project, 'commands/flagged/index.ts'),
    "import { defineCommand } from 'zhin.js/command'; export default defineCommand({ options: { limit: { type: 'integer' } }, execute: () => 'ok' });");

  // An outbound middleware that rebuilds the message and adds a component: the first pass is final.
  await put(join(project, 'components/footer/index.ts'),
    "import { defineComponent } from 'zhin.js/component'; export default defineComponent({ render: () => ' foot ${1+1}' });");
  await put(join(project, 'middlewares/footer/index.ts'),
    "import { component } from 'zhin.js/core/runtime'; import { defineMiddleware } from 'zhin.js/middleware';\n"
    + "export default defineMiddleware({ target: 'outbound', async handle({ input }, next) {\n"
    + "  const parts = (Array.isArray(input.payload) ? input.payload : [input.payload]).map(part => typeof part === 'string' ? part : { ...part });\n"
    + "  input.replace([...parts, 'from middleware ${1+1}', component('footer', {})]); await next(); } });");

  kit = await PluginTestKit.create({ projectRoot: project, commandPrefix: '/',
    config: { configVersion: 2, plugins: { ledger: './plugins/ledger', repeater: './plugins/repeater' } },
    installResources: ({ resources }) => {
      const database = new FakeDatabaseRootHost();
      resources.provide(databaseRootHostToken, database);
      resources.provide(databaseHostToken, new PluginDatabaseHost(rootPluginId(), database));
      const schedules = new FakeScheduleRootHost(new FakeClock());
      resources.provide(scheduleRootHostToken, schedules);
      resources.provide(scheduleHostToken, new PluginScheduleHost(rootPluginId(), schedules));
    } });
  await kit.start();
  const receive = async (content, sender = 'alice', kind = 'private') => {
    kit.clearDeliveries();
    await kit.receive({ conversation: { kind, id: 'room' }, sender: { id: sender }, content });
    return JSON.stringify(kit.deliveries.map(delivery => delivery.payload));
  };

  // A plugin that keeps the default still gets its own wording expanded.
  assert.match(await receive('/authored'), /sum 2/u);
  assert.match(await receive('/authored'), /from middleware \$\{1\+1\}.* foot 2/u);
  // Command reply of an official plugin: the note comes from the sender.
  const added = await receive('/ledger-add lunch 18.5 note-${1+1}');
  assert.match(added, /note-\$\{1\+1\}/u);
  assert.match(await receive('/ledger-list'), /note-\$\{1\+1\}/u);
  // `$reply` of an official middleware: the whole message is echoed.
  await receive('chant ${1+1}', 'a', 'group');
  await receive('chant ${1+1}', 'b', 'group');
  assert.match(await receive('chant ${1+1}', 'c', 'group'), /chant \$\{1\+1\}/u);
  // Framework notices quoting input, although the owning plugin keeps templates on.
  assert.match(await receive('/refuse ${1+1}'), /refused \$\{1\+1\}/u);
  assert.match(await receive('/flagged --x${1+1}'), /\$\{1\+1\}/u);
  console.log('MESSAGE_TEMPLATES_NATIVE_OK');
} finally { await kit?.close(); await rm(project, { recursive: true, force: true }); }
