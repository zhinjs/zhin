import { describe, expect, it } from 'vitest';
import { renderAlertTestResult } from '../src/commands/alert.js';

describe('zhin alert test', () => {
  it('explains a missing configuration', () => {
    const rendered = renderAlertTestResult({ configured: false, results: [] });
    expect(rendered.ok).toBe(false);
    expect(rendered.lines.join('\n')).toContain('gateway.alerts.channels');
  });

  it('lists each channel and fails when one did not deliver', () => {
    const rendered = renderAlertTestResult({ configured: true, results: [
      { channel: 'webhook#1 (wecom)', ok: true },
      { channel: 'bot#2 (icqq/ops → private:1)', ok: false, error: 'instance is not running' },
    ] });
    expect(rendered.ok).toBe(false);
    expect(rendered.lines[0]).toBe('✓ webhook#1 (wecom)');
    expect(rendered.lines[1]).toBe('✗ bot#2 (icqq/ops → private:1)：instance is not running');
  });
});
