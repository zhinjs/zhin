import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { diagnoseOptionalPeers, optionalPeersToDeclare, formatOptionalPeerFixCommand, ADAPTERS_PREFER_HTML_IMAGE } from '../../src/wizard/optional-peers.js';
import { diagnoseUpgradeToL4 } from '../../src/wizard/upgrade-l4.js';

describe('diagnoseOptionalPeers', () => {
  it('requires speech when transcribe strategy is set', () => {
    const result = diagnoseOptionalPeers('/tmp', {
      configVersion: 2, ai: { enabled: true, multimodal: { audio: { strategy: 'transcribe' } } },
    }, { dependencies: {} });
    expect(result.speech?.required).toBe(true);
    expect(result.speech?.missingFromPackageJson).toContain('@zhin.js/speech');
  });

  it('rejects legacy list-form plugins', () => {
    expect(() => diagnoseOptionalPeers('/tmp', {
      plugins: ['@zhin.js/adapter-kook'],
    }, { dependencies: {} })).toThrow(/configVersion must be 2/);
  });

  it('requires the HTML renderer for new runtime plugins map with html-image adapter instanceKey', () => {
    const result = diagnoseOptionalPeers('/tmp', {
      configVersion: 2, plugins: { kook: '@zhin.js/adapter-kook' }, kook: { endpoints: [{ id: 'kook-bot', token: '${KOOK_TOKEN}' }] },
    }, { dependencies: {} });
    expect(result.htmlRenderer?.required).toBe(true);
    expect(result.htmlRenderer?.missingFromPackageJson).toEqual(['@zhin.js/components', '@pixel.js/shotium']);
    expect(formatOptionalPeerFixCommand(result.htmlRenderer!)).toMatch(/^pnpm add @zhin\.js\/components@latest "@pixel\.js\/shotium@\^0\.\d+\.\d+"$/u);
  });

  it('asks only for the engine when the project already has the component package', () => {
    const result = diagnoseOptionalPeers('/tmp', { configVersion: 2, htmlRenderer: { width: 540 } }, {
      dependencies: { '@zhin.js/components': '^1.2.5' },
    });
    expect(result.htmlRenderer?.missingFromPackageJson).toEqual(['@pixel.js/shotium']);
  });

  it.each([
    ['a release without /html', { '.': './lib/index.js' }, ['@zhin.js/components']],
    ['a release with /html', { '.': './lib/index.js', './html': './lib/html/index.js', './package.json': './package.json' }, []],
  ])('checks that the installed component package can render: %s', (_name, exports, outdated) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-optional-peers-'));
    try {
      for (const [name, manifest] of Object.entries({ '@zhin.js/components': { exports }, '@pixel.js/shotium': {} })) {
        const directory = path.join(cwd, 'node_modules', name);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version: '1.2.5', ...manifest }));
      }
      const pkg = { dependencies: { '@zhin.js/components': '^1.2.5', '@pixel.js/shotium': '^0.12.1' } };
      fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify(pkg));
      const { htmlRenderer } = diagnoseOptionalPeers(cwd, { configVersion: 2, htmlRenderer: {} }, pkg);
      expect(htmlRenderer?.outdated).toEqual(outdated);
      expect(optionalPeersToDeclare(htmlRenderer!)).toEqual(outdated);
      expect(formatOptionalPeerFixCommand(htmlRenderer!)).toBe(outdated.length > 0 ? 'pnpm add @zhin.js/components@latest' : 'pnpm install');
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('does not require the HTML renderer for plugins map without html-image adapters', () => {
    const result = diagnoseOptionalPeers('/tmp', {
      configVersion: 2, plugins: { sandbox: '@zhin.js/adapter-sandbox' }, sandbox: { endpoints: [{ id: 'sandbox-bot' }] },
    }, { dependencies: {} });
    expect(result.htmlRenderer).toBeUndefined();
  });

  it('does not require peers for minimal IM-only config', () => {
    const result = diagnoseOptionalPeers('/tmp', { configVersion: 2, ai: { enabled: false } }, { dependencies: {} });
    expect(result.speech).toBeUndefined();
    expect(result.htmlRenderer).toBeUndefined();
  });
});

describe('diagnoseUpgradeToL4', () => {
  it('lists missing AI deps when ai disabled', () => {
    const result = diagnoseUpgradeToL4('/tmp', { configVersion: 2, ai: { enabled: false } }, { dependencies: {} });
    expect(result.missingAiDeps.length).toBeGreaterThan(0);
    expect(result.configSnippets.some((s) => s.includes('speech:'))).toBe(true);
  });
});

describe('ADAPTERS_PREFER_HTML_IMAGE', () => {
  it('includes kook', () => {
    expect(ADAPTERS_PREFER_HTML_IMAGE.has('kook')).toBe(true);
  });
});
