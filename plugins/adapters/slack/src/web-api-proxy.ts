import { fetch as dispatcherFetch, FormData as DispatcherFormData } from 'undici';
import type { FetchFunction } from '@slack/web-api';
import { createLoopbackDispatcher } from './loopback-dispatcher.js';

export interface SlackWebApiProxy { readonly port: number }

export interface SlackWebApiTransport {
  readonly fetch: FetchFunction;
  destroy(): void;
}

/** Undici only encodes its own FormData class, while the SDK builds bodies with the global one. */
function dispatcherBody(body: unknown): unknown {
  if (!(body instanceof globalThis.FormData)) return body;
  const form = new DispatcherFormData();
  for (const [name, value] of body) form.append(name, value);
  return form;
}

/** JSON Web API only: keep slack.com identity, route TCP to a fixed loopback port. */
export function createSlackWebApiTransport(proxy: SlackWebApiProxy): SlackWebApiTransport {
  const { dispatcher, destroy } = createLoopbackDispatcher({ hostname: 'slack.com', port: proxy.port,
    reject: () => new Error('Slack Web API proxy rejected destination identity') });
  return {
    // Pair fetch and its dispatcher from the same Undici version; Node's bundled handler protocol may differ.
    fetch: ((url, init) => dispatcherFetch(url as string, { ...init, body: dispatcherBody(init?.body), dispatcher } as Parameters<typeof dispatcherFetch>[1])) as FetchFunction,
    destroy,
  };
}
