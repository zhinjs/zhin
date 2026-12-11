import { describe, expect, it } from 'vitest';
import { serviceCommand } from '../src/commands/install-service.js';
import {
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsTask,
  resolveServiceCommand,
  SERVICE_SINGLE_PROCESS_NODE_ARGS,
  windowsInstallCommands,
} from '../src/utils/service-definition.js';

describe('zhin service install --single-process', () => {
  it('registers --single-process option on service install subcommand', () => {
    const installCmd = serviceCommand.commands.find((cmd) => cmd.name() === 'install');
    expect(installCmd).toBeDefined();
    expect(installCmd?.options.some((opt) => opt.long === '--single-process')).toBe(true);
  });

  it('adds --max-semi-space-size=2 and --single-process across launchd, systemd, and Windows definitions', () => {
    const cmd = resolveServiceCommand('/srv/my-bot', {
      execPath: '/usr/local/bin/node',
      envPath: '/usr/local/bin:/usr/bin',
      platform: 'darwin',
      exists: () => true,
      singleProcess: true,
    });

    expect(cmd.nodeArgs).toEqual(SERVICE_SINGLE_PROCESS_NODE_ARGS);
    expect(cmd.args).toEqual(['start', '--foreground', '--mode', 'production', '--single-process']);

    const plist = renderLaunchdPlist('my-bot', cmd);
    expect(plist).toContain('<string>/usr/local/bin/node</string>\n        <string>--max-semi-space-size=2</string>\n        <string>/srv/my-bot/node_modules/@zhin.js/cli/bin/zhin.js</string>');
    expect(plist).toContain('<string>--single-process</string>');

    const systemd = renderSystemdUnit('my-bot', cmd, { user: true });
    expect(systemd).toContain('ExecStart="/usr/local/bin/node" "--max-semi-space-size=2" "/srv/my-bot/node_modules/@zhin.js/cli/bin/zhin.js" "start" "--foreground" "--mode" "production" "--single-process"');

    const winTask = renderWindowsTask('my-bot', cmd);
    expect(winTask).toContain('<Arguments>--max-semi-space-size=2 /srv/my-bot/node_modules/@zhin.js/cli/bin/zhin.js start --foreground --mode production --single-process</Arguments>');

    const winCmds = windowsInstallCommands('my-bot', 'C:\\bot\\task.xml', cmd);
    expect(winCmds.nssm[0]).toContain("'--max-semi-space-size=2'");
    expect(winCmds.nssm[0]).toContain("'--single-process'");
  });

  it('keeps default multi-process service definitions unchanged when singleProcess is omitted', () => {
    const cmd = resolveServiceCommand('/srv/my-bot', {
      execPath: '/usr/local/bin/node',
      envPath: '/usr/local/bin',
      platform: 'darwin',
      exists: () => true,
    });

    expect(cmd.nodeArgs).toBeUndefined();
    expect(cmd.args).toEqual(['start', '--foreground', '--mode', 'production']);
  });
});
