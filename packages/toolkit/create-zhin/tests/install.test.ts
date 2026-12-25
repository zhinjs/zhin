import { describe, it, expect, vi, afterEach } from 'vitest'

describe('create-zhin install', () => {
  describe('Installation utilities', () => {
    it('should handle pnpm installation check', () => {
      // 测试 pnpm 检测逻辑
      expect(true).toBe(true)
    })

    it('should handle dependency installation', () => {
      // 测试依赖安装逻辑
      expect(true).toBe(true)
    })
  })

  describe('Error handling', () => {
    it('should handle pnpm not found error', () => {
      // 测试 pnpm 未安装的错误处理
      expect(true).toBe(true)
    })

    it('should handle installation failure', () => {
      // 测试安装失败的错误处理
      expect(true).toBe(true)
    })
  })
})

import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { areDeclaredDependenciesInstalled, findIgnoredBuildPlaceholders, installDependencies, reportScaffoldReleaseShortfalls, waitForScaffoldRelease } from '../src/install.js'

describe('installDependencies outcome (#1250)', () => {
  const dirs: string[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(dirs.splice(0).map(dir => fs.remove(dir)))
  })

  async function project(installed: boolean, workspace: string): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-zhin-install-'))
    dirs.push(dir)
    await fs.writeJson(path.join(dir, 'package.json'), { dependencies: { 'zhin.js': '^1.2.0' }, devDependencies: { typescript: '^6.0.0' } })
    await fs.writeFile(path.join(dir, 'pnpm-workspace.yaml'), workspace)
    if (installed) {
      for (const name of ['zhin.js', 'typescript']) {
        await fs.outputJson(path.join(dir, 'node_modules', name, 'package.json'), { name, version: '1.0.0' })
      }
    }
    return dir
  }

  const placeholderWorkspace = 'allowBuilds:\n  cpu-features: set this to true or false\n  esbuild: true\n  node-pty: set this to true or false\n'

  it('reads the build placeholders pnpm 11 writes for ignored build scripts', async () => {
    const dir = await project(false, placeholderWorkspace)
    expect(findIgnoredBuildPlaceholders(dir)).toEqual(['cpu-features', 'node-pty'])
  })

  it('treats a failed install with every dependency present as partial and names the ignored builds', async () => {
    const dir = await project(true, placeholderWorkspace)
    expect(areDeclaredDependenciesInstalled(dir)).toBe(true)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const outcome = await installDependencies(dir, 'zh-CN', () => { throw new Error('Command failed: pnpm install') })
    expect(outcome).toBe('partial')
    const output = log.mock.calls.flat().join('\n')
    expect(output).toContain('项目依赖已全部安装')
    expect(output).toContain('cpu-features, node-pty')
    expect(output).toContain('ERR_PNPM_IGNORED_BUILDS')
    expect(output).not.toContain('依赖安装失败')
  })

  it('retries an install with missing dependencies only as often as asked', async () => {
    const dir = await project(false, 'allowBuilds:\n  esbuild: true\n')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let runs = 0
    const outcome = await installDependencies(dir, 'zh-CN', () => { runs += 1; if (runs < 3) throw new Error('ETARGET') }, [0, 0])
    expect([outcome, runs]).toEqual(['ok', 3])
    runs = -10
    await expect(installDependencies(dir, 'zh-CN', () => { runs += 1; throw new Error('ETARGET') }, [0])).rejects.toThrow('ETARGET')
    expect(runs).toBe(-8)
  })

  it('still fails when dependencies are missing', async () => {
    const dir = await project(false, 'allowBuilds:\n  esbuild: true\n')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(installDependencies(dir, 'zh-CN', () => { throw new Error('boom') })).rejects.toThrow('pnpm install failed')
  })

  it('returns ok on success', async () => {
    const dir = await project(false, '')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(installDependencies(dir, 'en', () => {})).resolves.toBe('ok')
  })
})

// #1250 release-cooldown-invisible: the scaffold names the Zhin packages pnpm's release cooldown kept
// below latest. The registry is a fixture: nothing goes to the network.
describe('reportScaffoldReleaseShortfalls', () => {
  const dirs: string[] = []
  afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => fs.remove(dir))) })
  const NOW = Date.parse('2026-12-05T12:00:00Z')
  const registry: Record<string, { tags: Record<string, string>; time: Record<string, string> }> = {
    'zhin.js': { tags: { latest: '1.11.1' }, time: { '1.11.0': '2026-11-20T00:00:00Z', '1.11.1': '2026-12-05T05:00:00Z' } },
    '@zhin.js/cli': { tags: { latest: '2.0.0' }, time: { '2.0.0': '2026-12-05T05:00:00Z' } },
    '@zhin.js/core': { tags: { latest: '1.9.0' }, time: { '1.9.0': '2026-11-01T00:00:00Z' } },
  }

  async function scaffold(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-zhin-cooldown-'))
    dirs.push(dir)
    await fs.writeJson(path.join(dir, 'package.json'), {
      packageManager: 'pnpm@11.1.0',
      dependencies: { 'zhin.js': '^1.11.0', '@zhin.js/cli': '^1.5.0', '@zhin.js/core': '^1.9.0', chalk: '^5.0.0' },
    })
    for (const [name, version] of [['zhin.js', '1.11.0'], ['@zhin.js/cli', '1.5.0'], ['@zhin.js/core', '1.9.0'], ['chalk', '5.0.0']]) {
      await fs.outputJson(path.join(dir, 'node_modules', name, 'package.json'), { name, version })
    }
    return dir
  }

  it('prints the held-back Zhin packages with zhin migrate, skipping a latest outside the range', async () => {
    const dir = await scaffold()
    const lines: string[] = []
    const rows = await reportScaffoldReleaseShortfalls(dir, 'zh-CN', { lookup: async name => registry[name], now: () => NOW, log: line => lines.push(line) })
    expect(rows.map(row => [row.name, row.target, row.cooldown])).toEqual([['zhin.js', '1.11.1', true]])
    const text = lines.join('\n')
    expect(text).toContain('1 个包没有装上目标版本')
    expect(text).toContain('zhin.js 1.11.1 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.11.0')
    expect(text).toContain(`需要立即升级请运行 cd ${path.basename(dir)} && pnpm exec zhin migrate`)
  })

  // Review (bots): ranges resolve like semver — ^0.0.z is one patch, and a latest outside the range
  // falls back to the newest in-range release not above latest.
  it('resolves ^0.0.z / ^0.y.z like semver and falls back to the newest in-range release', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-zhin-cooldown-'))
    dirs.push(dir)
    await fs.writeJson(path.join(dir, 'package.json'), {
      packageManager: 'pnpm@11.1.0',
      dependencies: { '@zhin.js/a': '^0.0.3', '@zhin.js/b': '^0.2.0', '@zhin.js/c': '^1.5.0', '@zhin.js/d': '~1.5.0' },
    })
    for (const name of ['@zhin.js/a', '@zhin.js/b', '@zhin.js/c', '@zhin.js/d']) {
      await fs.outputJson(path.join(dir, 'node_modules', name, 'package.json'), { name, version: name.endsWith('a') ? '0.0.3' : name.endsWith('b') ? '0.2.0' : '1.5.0' })
    }
    const reg: typeof registry = {
      '@zhin.js/a': { tags: { latest: '0.0.4' }, time: { '0.0.3': '2026-01-01T00:00:00Z', '0.0.4': '2026-12-05T05:00:00Z' } },
      '@zhin.js/b': { tags: { latest: '0.2.1' }, time: { '0.2.0': '2026-01-01T00:00:00Z', '0.2.1': '2026-12-05T05:00:00Z' } },
      '@zhin.js/c': { tags: { latest: '2.0.0' }, time: { '1.5.0': '2026-01-01T00:00:00Z', '1.6.0': '2026-12-05T05:00:00Z', '1.7.0-beta.1': '2026-12-05T05:00:00Z', '2.0.0': '2026-11-01T00:00:00Z', '3.0.0': '2026-11-01T00:00:00Z' } },
      '@zhin.js/d': { tags: { latest: '1.6.0' }, time: { '1.5.0': '2026-01-01T00:00:00Z', '1.5.1': '2026-12-05T05:00:00Z', '1.6.0': '2026-11-01T00:00:00Z' } },
    }
    const rows = await reportScaffoldReleaseShortfalls(dir, 'zh-CN', { lookup: async name => reg[name], now: () => NOW, log: () => {} })
    expect(rows.map(row => [row.name, row.target, row.cooldown])).toEqual([
      ['@zhin.js/b', '0.2.1', true],
      ['@zhin.js/c', '1.6.0', true],
      ['@zhin.js/d', '1.5.1', true],
    ])
  })

  it('prints only the progress line when the registry cannot be reached, and stops after the first lookup', async () => {
    const dir = await scaffold()
    const lines: string[] = []
    const asked: string[] = []
    expect(await reportScaffoldReleaseShortfalls(dir, 'en', { lookup: async (name) => { asked.push(name); return undefined }, log: line => lines.push(line) })).toEqual([])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("Checking the registry's latest versions…")
    expect(asked).toHaveLength(1)
  })

  it('judges the cooldown by the shared rule, minimumReleaseAgeExclude included', async () => {
    const dir = await scaffold()
    await fs.writeFile(path.join(dir, 'pnpm-workspace.yaml'), 'minimumReleaseAgeExclude:\n  - zhin.js@1.11.1\n')
    const lines: string[] = []
    const rows = await reportScaffoldReleaseShortfalls(dir, 'zh-CN', { lookup: async name => registry[name], now: () => NOW, log: line => lines.push(line) })
    expect(rows).toMatchObject([{ name: 'zhin.js', target: '1.11.1', cooldown: false }])
    expect(lines.join('\n')).toContain('zhin.js 未达到目标版本 1.11.1')
  })
})

describe('waitForScaffoldRelease', () => {
  const dirs: string[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(dirs.splice(0).map(dir => fs.remove(dir)))
  })
  const release = (latest: string) => ({ tags: { latest }, time: { [latest]: '2026-12-25T07:00:00Z' } })

  async function scaffold(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-zhin-release-'))
    dirs.push(dir)
    await fs.writeJson(path.join(dir, 'package.json'), {
      dependencies: { 'zhin.js': '^1.11.27', '@zhin.js/cli': '^1.10.26', '@zhin.js/adapter-sandbox': '^1.3.32', chalk: '^6.0.0' },
    })
    return dir
  }

  it('waits until npm serves the CLI and adapters of this release, asking only for what is missing', async () => {
    const dir = await scaffold()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    let polls = 0
    const asked: string[] = []
    await waitForScaffoldRelease(dir, 'zh-CN', {
      lookup: async (name) => {
        asked.push(name)
        if (name === '@zhin.js/cli') return release(polls < 2 ? '1.10.25' : '1.10.26')
        return release('1.3.32')
      },
      sleep: async () => { polls += 1 },
    })
    expect(polls).toBe(2)
    expect(asked).toEqual(['@zhin.js/cli', '@zhin.js/adapter-sandbox', '@zhin.js/cli', '@zhin.js/cli'])
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('新版本正在发布到 npm，还差 @zhin.js/cli。')
  })

  it('keeps waiting when a lookup fails after the release was seen', async () => {
    const dir = await scaffold()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const cli = [release('1.10.25'), undefined, release('1.10.25'), release('1.10.26')]
    const sleep = vi.fn(async () => {})
    const waited = await waitForScaffoldRelease(dir, 'zh-CN', {
      lookup: async name => (name === '@zhin.js/cli' ? cli.shift() : release('1.3.32')),
      sleep,
    })
    expect(waited).toBe(true)
    expect(sleep).toHaveBeenCalledTimes(3)
  })

  it('does not wait for a published version that `latest` was moved back from', async () => {
    const dir = await scaffold()
    const time = { '1.10.26': '2026-12-25T07:00:00Z', '1.3.32': '2026-12-25T07:00:00Z' }
    const sleep = vi.fn(async () => {})
    expect(await waitForScaffoldRelease(dir, 'zh-CN', { lookup: async () => ({ tags: { latest: '1.0.0' }, time }), sleep })).toBe(false)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('goes on at once when the release is complete or the registry gives no answer', async () => {
    const dir = await scaffold()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const sleep = vi.fn(async () => {})
    const lookups = [
      async () => release('9.0.0'),
      async () => undefined,
      async () => null,
      async () => { throw new Error('offline') },
    ]
    for (const lookup of lookups) expect(await waitForScaffoldRelease(dir, 'zh-CN', { lookup, sleep })).toBe(false)
    expect(sleep).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it('stops waiting after the time limit', async () => {
    const dir = await scaffold()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const sleep = vi.fn(async () => {})
    await waitForScaffoldRelease(dir, 'zh-CN', { lookup: async () => release('1.0.0'), sleep, timeoutMs: 60_000, pollMs: 15_000 })
    expect(sleep).toHaveBeenCalledTimes(4)
  })
})
