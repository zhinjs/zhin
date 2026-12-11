import * as fs from 'node:fs';
import * as path from 'node:path';

export function isIcqqSessionCacheFile(fileName: string, uin: string): boolean {
  if (!/^\d+$/u.test(uin)) return false;
  if (fileName === 'device.json' || fileName === `device-${uin}.json`) return true;
  if (fileName === `${uin}_token`) return true;
  if (!fileName.startsWith(`${uin}_`)) return false;
  const suffix = fileName.slice(uin.length + 1);
  return /^[a-z0-9._-]+_token(?:_bak)?$/iu.test(suffix);
}

/**
 * Safely removes ICQQ SDK device & token cache files for `uin` inside `dataDir`.
 * Rejects path escapes, skips symlinks/directories, and returns bare filenames only.
 */
export function clearIcqqSessionCacheFiles(
  dataDir: string,
  uin: string,
): { readonly removedFiles: readonly string[] } {
  const cleanUin = uin.trim();
  if (!/^\d+$/u.test(cleanUin)) {
    throw new Error('无效的 QQ 号，无法定位会话缓存文件');
  }
  const normalizedInput = path.resolve(dataDir);
  if (!fs.existsSync(normalizedInput)) {
    return { removedFiles: [] };
  }
  const baseStat = fs.lstatSync(normalizedInput);
  if (!baseStat.isDirectory() && !baseStat.isSymbolicLink()) {
    throw new Error('会话数据目录无效');
  }
  const resolvedDir = fs.realpathSync(normalizedInput);
  const resolvedDirStat = fs.statSync(resolvedDir);
  if (!resolvedDirStat.isDirectory()) {
    throw new Error('会话数据路径不是目录');
  }

  const removed: string[] = [];
  const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!isIcqqSessionCacheFile(entry.name, cleanUin)) continue;
    const candidate = path.resolve(resolvedDir, entry.name);
    if (path.dirname(candidate) !== resolvedDir) continue;
    const targetStat = fs.lstatSync(candidate);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) continue;
    fs.unlinkSync(candidate);
    removed.push(entry.name);
  }
  removed.sort((a, b) => a.localeCompare(b));
  return { removedFiles: Object.freeze(removed) };
}
