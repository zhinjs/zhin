import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Command } from 'commander';
import { checkVendoredPackages, vendorPrivatePackages, VENDOR_DIRECTORY, VENDOR_MANIFEST_FILE } from '@zhin.js/gateway/packages';
import { createStreamingPackageManager, resolveCommand, type PackageManagerName } from '@zhin.js/gateway/onboarding';
import { logger } from '../utils/logger.js';
import { requireProjectRoot } from '../utils/project-root.js';

interface VendorCommandOptions {
  scope?: string[];
  platform?: string[];
  dryRun?: boolean;
  check?: boolean;
  install?: boolean;
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

/**
 * Project `.npmrc` lines with a literal registry token (`…:_authToken=ghp_…`), which a delivered
 * project must not carry. A `${VAR}` reference is fine: unset on the customer's machine, npm and
 * pnpm only warn, and vendored packages never ask that registry.
 */
export async function npmrcTokenLines(root: string): Promise<string[]> {
  try {
    return (await readFile(path.join(root, '.npmrc'), 'utf8')).split(/\r?\n/u)
      .map(line => line.trim())
      .filter(line => !line.startsWith('#') && !line.startsWith(';') && /:_(?:authToken|auth|password)\s*=/u.test(line)
        && !/=\s*\$\{[A-Za-z_][A-Za-z0-9_]*\}\s*$/u.test(line));
  } catch {
    return [];
  }
}

/**
 * Refreshes the lockfile. pnpm only writes the lockfile (`--lockfile-only`): the binaries are for
 * the target platform, and on another machine pnpm 10 / 11 would fail linking the ones it skips.
 */
async function refreshLockfile(manager: PackageManagerName, root: string): Promise<void> {
  const write = (stream: 'stdout' | 'stderr', chunk: string) => (stream === 'stdout' ? process.stdout : process.stderr).write(chunk);
  if (manager === 'pnpm') {
    logger.info('运行 pnpm install --lockfile-only 刷新锁文件…');
    const resolved = resolveCommand('pnpm', ['install', '--lockfile-only']);
    await new Promise<void>((resolvePromise, reject) => {
      const child = spawn(resolved.command, [...resolved.args], {
        cwd: root, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        ...(resolved.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => write('stdout', chunk));
      child.stderr?.on('data', (chunk: string) => write('stderr', chunk));
      child.once('error', reject);
      child.once('close', code => (code === 0 ? resolvePromise() : reject(new Error(`pnpm install --lockfile-only exited with code ${code}`))));
    });
    return;
  }
  logger.info(`运行 ${manager} install 刷新锁文件…`);
  await createStreamingPackageManager(write, { manager })(['install', '--no-frozen-lockfile'], root);
}

export const vendorCommand = new Command('vendor')
  .description('把私有源上的依赖（如 @icqqjs/*、@wchats/*）打包进项目 vendor/，客户机器安装时不再需要私有源令牌')
  .option('-s, --scope <scope>', '按私有源处理的 scope（可重复）；默认取 .npmrc 里指向非默认源的 scope', collect)
  .option('-p, --platform <platform>', '客户机器的平台（可重复），如 linux-x64、linux-arm64、linux-x64-musl、darwin-arm64；默认沿用上次，首次为 linux-x64。只对 pnpm 生效（npm 等打包全部平台）', collect)
  .option('--dry-run', '只列出会打包的包，不写任何文件')
  .option('--check', '只检查：私有 scope 的依赖是否都已指向 vendor/ 且 tarball 齐全（不联网），不满足时退出码 1')
  .option('--no-install', '改完 package.json 后不运行包管理器刷新锁文件')
  .action(async (options: VendorCommandOptions) => {
    const located = requireProjectRoot(process.cwd(), { command: ['zhin', 'vendor'] });
    if (!located.ok) {
      logger.error(located.message);
      process.exitCode = 1;
      return;
    }
    const root = located.root;

    if (options.check) {
      const issues = await checkVendoredPackages(root, { ...(options.scope ? { scopes: options.scope } : {}) });
      if (!issues.length) {
        logger.success('私有依赖都已在 vendor/ 中并写好 overrides，客户机器安装不需要私有源令牌');
        return;
      }
      for (const issue of issues) logger.error(`${issue.name}：${issue.detail}`);
      logger.info('在有令牌的机器上运行 zhin vendor 修复');
      process.exitCode = 1;
      return;
    }

    try {
      const result = await vendorPrivatePackages(root, {
        ...(options.scope ? { scopes: options.scope } : {}),
        ...(options.platform ? { platforms: options.platform } : {}),
        dryRun: options.dryRun === true,
        onProgress: message => logger.info(message),
      });
      const { packages, scopes } = result.manifest;
      for (const entry of packages) logger.info(`  ${entry.name}@${entry.version}${entry.direct ? '' : '（间接依赖）'} → ${entry.file}`);
      for (const file of result.removed) logger.info(`  ${result.dryRun ? '将删除' : '已删除'}不再需要的 ${file}`);
      if (result.manifest.platforms?.length) {
        logger.info(`  目标平台：${result.manifest.platforms.join('、')}${result.excluded.length ? `（不打包其他平台的 ${result.excluded.join('、')}）` : ''}`);
      }
      for (const name of result.restored) logger.info(`  ${result.dryRun ? '将恢复' : '已恢复'} ${name} 原来的版本范围（不再按私有包处理）`);
      for (const warning of result.warnings) logger.warn(warning);
      for (const conflict of result.conflicts) {
        logger.warn(`${conflict.requiredBy} 需要 ${conflict.name}@${conflict.range}，但只能交付一个版本：${conflict.version}`);
      }
      if (!packages.length) {
        if (!result.removed.length && !result.restored.length) {
          logger.info(scopes.length
            ? `项目没有 ${scopes.join('、')} 下的依赖，无需打包`
            : '没有找到私有源依赖：.npmrc 里没有指向非默认源的 scope（可用 --scope 指定）');
          return;
        }
      }
      if (result.dryRun) {
        logger.info(`（预览）将打包 ${packages.length} 个包，未写入任何文件`);
        return;
      }
      if (result.written.length) logger.info(`已改写：${result.written.join('、')}`);
      if (!packages.length) {
        if (options.install !== false) await refreshLockfile(result.manager, root);
        return;
      }
      logger.success(`已把 ${packages.length} 个私有包放进 ${VENDOR_DIRECTORY}/，清单见 ${VENDOR_DIRECTORY}/${VENDOR_MANIFEST_FILE}`);

      if (options.install !== false) {
        await refreshLockfile(result.manager, root);
        if (result.manager === 'pnpm' && result.manifest.platforms?.length) {
          logger.info(`只更新了锁文件：原生包是按 ${result.manifest.platforms.join('、')} 打包的，不是这些平台的机器上不要在这个项目里运行 pnpm install`);
        }
      } else {
        logger.info(`记得运行 ${result.manager} install 刷新锁文件`);
      }

      logger.info(`交付时连同 ${VENDOR_DIRECTORY}/ 目录、package.json 和锁文件${result.written.includes('pnpm-workspace.yaml') ? '、pnpm-workspace.yaml' : ''}一起提交或拷贝；客户机器直接安装即可，建议用同一大版本的 pnpm（package.json 的 packageManager）`);
      const tokens = await npmrcTokenLines(root);
      if (tokens.length) {
        logger.warn('项目 .npmrc 里还有令牌配置，交付前删掉这些行（客户机器不需要）：');
        for (const line of tokens) logger.warn(`  ${line.replace(/=.*/u, '=…')}`);
      }
    } catch (error) {
      logger.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });
