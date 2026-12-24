/** Owner-scoped HTTP transport for AI SDK and direct provider requests. */
import { currentRuntime } from '@zhin.js/kernel/js-runtime';
import type { ProxyAgent as UndiciProxyAgent } from 'undici';

export interface AiHttpTransportOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly proxyUrl?: string;
}

export function resolveAiProxyUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  return env.HTTPS_PROXY?.trim()
    || env.https_proxy?.trim()
    || env.HTTP_PROXY?.trim()
    || env.http_proxy?.trim()
    || undefined;
}

export class AiHttpTransport {
  readonly fetch: typeof globalThis.fetch;
  #proxyAgentPromise?: Promise<{ readonly agent: UndiciProxyAgent; readonly undiciFetch: typeof import('undici').fetch }>;
  #disposed = false;

  constructor(options: AiHttpTransportOptions = {}) {
    const proxyUrl = options.proxyUrl?.trim();
    if (!proxyUrl) {
      this.fetch = options.fetch ?? globalThis.fetch;
      return;
    }

    if (currentRuntime().id === 'bun') {
      // Bun replaces `undici` with a stub: its ProxyAgent ignores the proxy URL and has no `close()`.
      // Bun's own fetch takes the proxy per request, and there is no agent to close.
      // Unlike undici's ProxyAgent it also honours NO_PROXY: hosts listed there are reached directly.
      this.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
        globalThis.fetch(input, { ...init, proxy: proxyUrl } as RequestInit)) as typeof globalThis.fetch;
      return;
    }

    this.#proxyAgentPromise = import('undici').then(({ ProxyAgent, fetch: undiciFetch }) => {
      const agent = new ProxyAgent(proxyUrl);
      return { agent, undiciFetch };
    });
    // Prevent unhandledRejection if ProxyAgent construction fails before first fetch/dispose.
    void this.#proxyAgentPromise.catch(() => undefined);

    this.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const { agent, undiciFetch } = await this.#proxyAgentPromise!;
      return undiciFetch(input as Parameters<typeof undiciFetch>[0], {
        ...(init as Parameters<typeof undiciFetch>[1]),
        dispatcher: agent,
      });
    }) as unknown as typeof globalThis.fetch;
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    const loaded = await this.#proxyAgentPromise?.catch(() => undefined);
    await loaded?.agent.close();
  }
}

export function createAiHttpTransport(
  env: Readonly<Record<string, string | undefined>> = process.env,
): AiHttpTransport {
  return new AiHttpTransport({ proxyUrl: resolveAiProxyUrl(env) });
}
