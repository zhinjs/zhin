import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { declarePluginInApp } from '../src/commands/new.js';

let root: string;
const config = () => fs.readFileSync(path.join(root, 'zhin.config.yml'), 'utf8');

function install(name: string): void {
  fs.mkdirSync(path.join(root, 'node_modules', name), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', name, 'package.json'), '{}');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-new-'));
  fs.writeFileSync(path.join(root, 'zhin.config.yml'), '# my bot\nconfigVersion: 2\nplugins:\n  sandbox: "@zhin.js/adapter-sandbox"\nsandbox:\n  commandPrefix: /\n');
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

it('mounts an installed plugin and keeps the rest of the file', async () => {
  install('zhin.js-ping');
  expect(await declarePluginInApp(root, 'ping', 'zhin.js-ping')).toBe(true);
  expect(config()).toContain('# my bot');
  expect(config()).toContain('commandPrefix: /');
  expect(config()).toMatch(/plugins:\n {2}sandbox: "@zhin\.js\/adapter-sandbox"\n {2}ping: "?zhin\.js-ping"?\n/u);
  // Again: nothing to do.
  const once = config();
  expect(await declarePluginInApp(root, 'ping', 'zhin.js-ping')).toBe(true);
  expect(config()).toBe(once);
});

it('leaves the file alone when the plugin is not installed, the name is taken or reserved', async () => {
  const before = config();
  expect(await declarePluginInApp(root, 'ping', 'zhin.js-ping')).toBe(false);
  install('zhin.js-sandbox');
  expect(await declarePluginInApp(root, 'sandbox', 'zhin.js-sandbox')).toBe(false);
  install('zhin.js-http');
  expect(await declarePluginInApp(root, 'http', 'zhin.js-http')).toBe(false);
  expect(config()).toBe(before);
});
