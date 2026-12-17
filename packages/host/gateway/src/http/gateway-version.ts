import { readFileSync } from 'node:fs';

let cachedVersion: string | undefined;
/** `@zhin.js/gateway` version. */
export function gatewayVersion(): string {
  if (cachedVersion) return cachedVersion;
  for (const rel of ['../../package.json', '../package.json']) {
    try {
      const manifest = JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as { name?: unknown; version?: unknown };
      if (manifest.name === '@zhin.js/gateway' && typeof manifest.version === 'string') {
        cachedVersion = manifest.version;
        return cachedVersion;
      }
    } catch { /* try next */ }
  }
  cachedVersion = '0.0.0';
  return cachedVersion;
}
