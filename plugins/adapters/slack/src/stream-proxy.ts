import { getLogger } from '@zhin.js/logger';
import { createDirectDispatcher, createLoopbackDispatcher, type SlackDispatcher } from './loopback-dispatcher.js';

export interface SlackStreamProxy { readonly port: number; readonly serverName: string }

/** WebSocket only: `apps.connections.open` keeps going to slack.com directly. */
export function createSlackStreamDispatcher(proxy?: SlackStreamProxy): SlackDispatcher {
  if (!proxy) return createDirectDispatcher();
  return createLoopbackDispatcher({ hostname: proxy.serverName, port: proxy.port, reject: hostname => {
    getLogger('slack').warn(`Stream proxy rejected gateway hostname: ${hostname}`);
    return new Error('Slack Stream proxy gateway identity changed; update fixed upstream before retrying');
  } });
}
