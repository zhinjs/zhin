import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hideErrorPaths, hideManagementPaths, hideServerPaths } from '../../../src/instance/console/server-paths.js';

const ROOT = '/srv/my bots/acme';

describe('server paths in Console text', () => {
  it.skipIf(process.platform === 'win32').each([
    [`Invalid manifest:\n- ${ROOT}/plugins/a/package.json#zhin is required`, 'Invalid manifest:\n- ./plugins/a/package.json#zhin is required'],
    [`Nested workspace is not allowed: ${ROOT}`, 'Nested workspace is not allowed: .'],
    [`open '${ROOT}/a.json'`, "open './a.json'"],
    ['Plugin cycle detected: /opt/x/one -> /opt/x/two', 'Plugin cycle detected: …/one -> …/two'],
    ['at file:///opt/x/one.js:3:4', 'at …/one.js:3:4'],
    ['failed:/opt/x/one.js', 'failed:…/one.js'],
    ['/srv/my', '…/my'],
    ['open //host/share/a.js, file://host/share/b.js:3', 'open …/a.js, …/b.js:3'],
    [`${ROOT}/a.json和${ROOT}/b.json:${ROOT}/c`, './a.json和./b.json:./c'],
    ["读取 '/opt/Acme Corp/a.json'失败", "读取 '…/a.json'失败"],
    ["- /opt/o'brien corp/x/package.json#zhin", '- …/package.json#zhin'],
    ['Cannot read /opt/a/x.js, required at ./plugins/w/package.json#zhin', 'Cannot read …/x.js, required at ./plugins/w/package.json#zhin'],
    ["stat '/home/o'brien/Acme Corp, Inc/a.json' failed, '/opt/b c/d'", "stat '…/a.json' failed, '…/d'"],
    ['Invalid manifest:\n- /opt/Acme Corp/客户：甲/x/package.json#zhin.entry must be a string\n- /opt/b c/package.json#name', 'Invalid manifest:\n- …/package.json#zhin.entry must be a string\n- …/package.json#name'],
    ['a ->/opt/shared(old)/client/a.json', 'a ->…/a.json'],
    [`${ROOT}/commands/hi/[name]/index.ts`, './commands/hi/[name]/index.ts'],
  ])('%s', (text, expected) => {
    expect(hideServerPaths(text, ROOT)).toBe(expected);
    expect(hideServerPaths(expected, ROOT)).toBe(expected);
  });

  it('does not take a sibling directory for the project', () => {
    expect(hideServerPaths('/srv/bot-old/a.json /srv/bot.bak/b.json', '/srv/bot')).toBe('…/a.json …/b.json');
  });

  it('hides Windows paths', () => {
    expect(hideServerPaths(String.raw`stat C:\Users\me\bot\package.json`)).toBe(String.raw`stat …\package.json`);
    expect(hideServerPaths(String.raw`stat \\host\share\package.json`)).toBe(String.raw`stat …\package.json`);
    expect(hideServerPaths(String.raw`stat 'C:\Users\John Doe\bot\package.json'`)).toBe(String.raw`stat '…\package.json'`);
    expect(hideServerPaths('at file:///C:/Users/me/a.js')).toBe('at …\\a.js');
  });

  it.each([
    'Cannot resolve @zhin.js/command from my-plugin: it is declared but not installed; run pnpm install',
    'see https://zhin.js.org/guide/plugins#migrate', './plugins/a', '…/a.json', 'remove commands/ or 插件/命令', '1/2', 'commands/[name]/index.ts',
    'commands/<name>/index.ts', 'must start with "/" but got "abc"', "expected 'string'/'number' here",
  ])('keeps %s', text => expect(hideServerPaths(text, '/srv/bot')).toBe(text));

  it.skipIf(process.platform === 'win32')('recognizes the project behind a symbolic link', async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'zhin-server-paths-')));
    try {
      await mkdir(join(directory, 'real'));
      await symlink(join(directory, 'real'), join(directory, 'link'));
      expect(hideServerPaths(`${directory}/real/plugins/a and ${directory}/link/b`, join(directory, 'link'))).toBe('./plugins/a and ./b');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('touches only the message fields of an answer and keeps the error class', () => {
    const answer = { issues: ['/opt/x/a.js'], packageName: './plugins/a', validation: { errors: [{ path: '$.path', message: '/hook/a is taken' }] } };
    expect(hideManagementPaths(answer, '/srv/bot')).toEqual({ ...answer, issues: ['…/a.js'] });
    expect(hideManagementPaths({ plan: { warnings: ['/opt/x/a.js'] }, state: answer }, '/srv/bot')).toMatchObject({ plan: { warnings: ['…/a.js'] }, state: { issues: ['…/a.js'] } });
    class OperationError extends Error { readonly completedStages = ['installed']; readonly state = answer; }
    const hidden = hideErrorPaths(new OperationError('EACCES /opt/x/a.js'), '/srv/bot') as OperationError;
    expect(hidden).toBeInstanceOf(OperationError);
    expect(hidden).toMatchObject({ message: 'EACCES …/a.js', completedStages: ['installed'], state: { issues: ['…/a.js'] } });
    expect(hidden.stack).toBeTypeOf('string');
  });
});
