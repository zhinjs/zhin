import { isIP } from 'node:net';
import type { EnvHttpProxyAgent } from 'undici';
import { currentRuntime } from '@zhin.js/kernel/js-runtime';
import { getLogger } from '@zhin.js/logger';
import { isBlockedIpAddress } from '../../security/index.js';

type Environment = Readonly<Record<string, string | undefined>>;

const PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks:', 'socks5:']);

/** A usable proxy URL for one variable, `''` when unset or unsupported. Never logs the value: it may hold credentials. */
function proxyUrl(environment: Environment, name: string): string {
  const value = environment[name.toLowerCase()]?.trim() || environment[name]?.trim();
  if (!value) return '';
  // Like curl, `host:port` without a scheme means an HTTP proxy.
  const url = value.includes('://') ? value : `http://${value}`;
  try {
    const { protocol, username, password } = new URL(url);
    // undici decodes the credentials and throws on a stray `%`.
    decodeURIComponent(`${username}:${password}`);
    if (PROXY_PROTOCOLS.has(protocol)) return url;
  } catch {
    // Reported below, without the parser's message.
  }
  getLogger('inference').warn(
    `${name} is not a supported proxy URL (http, https or socks5); model requests ignore it`
  );
  return '';
}

/**
 * Hosts only this machine or its own network can answer: local model servers (Ollama, vLLM, …) must
 * keep working when a proxy is configured without a matching NO_PROXY.
 */
function isLocalHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/^\[|\]$|\.$/gu, '');
  // isBlockedIpAddress() answers `true` for anything that is not an IP address.
  if (isIP(name)) return isBlockedIpAddress(name);
  return !name.includes('.') || /\.(?:localhost|local|internal)$/u.test(name);
}

/**
 * Importing undici replaces the dispatcher behind Node's own `fetch` (`undici.globalDispatcher.1`),
 * which would turn off NODE_USE_ENV_PROXY=1 for every other request of the process: put it back.
 */
async function importUndici(): Promise<typeof import('undici')> {
  const key = Symbol.for('undici.globalDispatcher.1');
  const globals = globalThis as unknown as Record<symbol, unknown>;
  const dispatcher = globals[key];
  const undici = await import('undici');
  if (globals[key] !== dispatcher) globals[key] = dispatcher;
  return undici;
}

export interface HostModelTransport {
  readonly fetch: typeof globalThis.fetch;
  /** Drops the proxy connections. Safe to call more than once. */
  close(): Promise<void>;
}

/**
 * Transport of the Host's own model accounts: HTTPS_PROXY / HTTP_PROXY / NO_PROXY of the process
 * apply, which Node's `fetch` ignores unless started with NODE_USE_ENV_PROXY=1. Personal accounts
 * never use it; they connect to the address their SSRF check approved (`personal-network.ts`).
 */
export function createHostModelTransport(
  environment: Environment = process.env,
  runtime: string = currentRuntime().id
): HostModelTransport {
  // Bun's fetch reads the proxy variables itself, and its `undici` is a stub without dispatchers.
  const httpProxy = runtime === 'bun' ? '' : proxyUrl(environment, 'HTTP_PROXY');
  const httpsProxy = runtime === 'bun' ? '' : proxyUrl(environment, 'HTTPS_PROXY');
  if (!httpProxy && !httpsProxy)
    return { fetch: (input, init) => globalThis.fetch(input, init), close: async () => {} };

  const noProxy = environment.no_proxy?.trim() || environment.NO_PROXY?.trim() || '';
  let closed = false;
  let loading:
    | Promise<{ agent: EnvHttpProxyAgent; fetch: typeof import('undici').fetch }>
    | undefined;
  // undici is loaded on the first proxied request, so a Host without one never pays for it.
  const load = () =>
    (loading ??= importUndici().then(({ EnvHttpProxyAgent, fetch }) => ({
      // HTTP/1.1 like Node's own fetch; undici 8 would otherwise negotiate HTTP/2.
      agent: new EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy, allowH2: false }),
      fetch,
    })));
  return {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : input);
      if (isLocalHost(target.hostname)) return globalThis.fetch(input, init);
      if (closed) throw new Error('Host model transport is closed');
      const { agent, fetch } = await load();
      // The dispatcher and fetch must come from the same undici; Node's bundled one may differ.
      return fetch(target, {
        ...(init as Parameters<typeof fetch>[1]),
        dispatcher: agent,
      });
    }) as typeof globalThis.fetch,
    async close() {
      closed = true;
      const loaded = await loading?.catch(() => undefined);
      await loaded?.agent.destroy();
    },
  };
}
