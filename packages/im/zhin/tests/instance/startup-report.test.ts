import { startupReadyLine, startupReport } from '../../src/instance/startup-report.js';

const snapshot = { generation: 1, plugins: 2, capabilities: 20, projections: 5 };

describe('instance startup report (#1250 instance-startup-json-in-logs)', () => {
  it('is one log line under the gateway', () => {
    expect(startupReport(snapshot, { supervised: true, once: false })).toEqual({ kind: 'log', line: '实例已就绪：第 1 代，2 个插件，20 项能力' });
    expect(startupReadyLine(snapshot)).not.toContain('\n');
  });

  it('keeps the JSON snapshot for --once and for a standalone instance', () => {
    for (const context of [{ supervised: true, once: true }, { supervised: false, once: true }, { supervised: false, once: false }]) {
      const report = startupReport(snapshot, context);
      expect(report.kind).toBe('json');
      expect(JSON.parse((report as { text: string }).text)).toEqual({ started: true, ...snapshot });
    }
  });
});
