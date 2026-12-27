import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Native child process: discovery and public imports share one Feature realm.
it('official plugins and framework notices send quoted input as written, other plugins keep templates', async () => {
  const script = fileURLToPath(new URL('./message-templates-native.mjs', import.meta.url));
  const result = await promisify(execFile)(process.execPath, ['--conditions=development', '--import', 'tsx', script], { timeout: 30000 });
  expect(result.stdout).toContain('MESSAGE_TEMPLATES_NATIVE_OK');
}, 35000);
