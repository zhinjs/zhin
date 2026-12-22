import type { LarkCardAction } from './cards.js';
import * as lark from '@larksuiteoapi/node-sdk';
import { getAdapterLogger } from '@zhin.js/logger';
import { createLarkStreamAgent } from './stream-proxy.js';
import type { LarkMessage, ResolvedLarkConfig } from './protocol.js';
import type { LarkReactionEvent, LarkReactionEventType } from './reaction.js';
import { bridgeLarkSdkLogger, DEFAULT_LARK_SDK_LOG_LEVEL, toLarkLoggerLevel } from './sdk-logger.js';

export interface LarkLongConnection {
  /** Resolves only after the transport handshake, never merely after SDK start(). */
  connect(): Promise<void>;
  close(): void;
}
export interface LarkLongConnectionOptions {
  readonly config: ResolvedLarkConfig;
  readonly receive: (message: LarkMessage, nativeEvent?: unknown) => void;
  readonly cardAction?: (event: LarkCardAction) => void;
  /** Message reactions (`im.message.reaction.created_v1` / `deleted_v1`). */
  readonly reaction?: (event: LarkReactionEvent, type: LarkReactionEventType, eventId?: string) => void;
  readonly disconnected: () => void;
}
export type LarkLongConnectionFactory = (options: LarkLongConnectionOptions) => LarkLongConnection;

const PONG_TIMEOUT_SECONDS = 30;

/** The SDK owns wire framing / acknowledgements / ping; Zhin owns reconnect. */
export const createLarkLongConnection: LarkLongConnectionFactory = ({ config, receive, cardAction, reaction, disconnected }) => {
  let cancelled = false;
  let ready = false;
  let settleReady!: () => void;
  let settleError!: (error: Error) => void;
  const connected = new Promise<void>((resolve, reject) => {
    settleReady = resolve;
    settleError = reject;
  });
  // close-before-connect must never create an unhandled rejection.
  connected.catch(() => {});
  const agent = config.streamProxy ? createLarkStreamAgent(config.streamProxy) : undefined;
  const sdkLogLevel = config.logLevel ?? DEFAULT_LARK_SDK_LOG_LEVEL;
  const sdkLogger = bridgeLarkSdkLogger(
    getAdapterLogger('lark', config.id),
    sdkLogLevel,
    [config.appSecret, config.encryptKey, config.verificationToken],
  );
  const client = new lark.WSClient({
    appId: config.appId,
    appSecret: config.appSecret,
    agent,
    domain: config.isFeishu ? lark.Domain.Feishu : lark.Domain.Lark,
    autoReconnect: false,
    // Off by default in the SDK: without it a half-open link looks connected while events are lost.
    wsConfig: { pingTimeout: PONG_TIMEOUT_SECONDS },
    loggerLevel: toLarkLoggerLevel(sdkLogLevel),
    logger: sdkLogger,
    onReady: () => {
      if (cancelled) { client.close({ force: true }); return; }
      ready = true;
      settleReady();
    },
    onError: () => {
      if (cancelled) return;
      if (ready) disconnected();
      else settleError(new Error('Lark long connection failed'));
    },
  });
  const dispatcher = new lark.EventDispatcher({}).register({
    'card.action.trigger': (event: LarkCardAction) => { if (!cancelled) cardAction?.(event as LarkCardAction); return {}; },
    'im.message.receive_v1': (event) => {
      if (!cancelled) receive({ ...event.message, sender: event.sender }, event);
      // No downstream send is awaited: SDK ACK remains within its 3-second window.
    },
    'im.message.reaction.created_v1': (event: LarkReactionEvent & { event_id?: string }) => {
      if (!cancelled) reaction?.(event, 'im.message.reaction.created_v1', event.event_id);
    },
    'im.message.reaction.deleted_v1': (event: LarkReactionEvent & { event_id?: string }) => {
      if (!cancelled) reaction?.(event, 'im.message.reaction.deleted_v1', event.event_id);
    },
  });
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  return {
    async connect() {
      if (cancelled) throw new Error('Lark long connection stopped');
      const deadline = setTimeout(() => settleError(new Error('Lark long connection handshake timed out')), 30_000);
      try {
        await client.start({ eventDispatcher: dispatcher });
        await connected;
        if (cancelled) { client.close({ force: true }); return; }
        // 重复 connect() 时先清理旧的健康检查定时器，避免泄漏。
        if (healthTimer) clearInterval(healthTimer);
        healthTimer = setInterval(() => {
          if (!cancelled && ready && client.getConnectionStatus().state !== 'connected') {
            ready = false;
            disconnected();
          }
        }, 1_000);
        healthTimer.unref();
      } catch (error) {
        client.close({ force: true });
        agent?.destroy();
        throw error;
      } finally { clearTimeout(deadline); }
    },
    close() {
      cancelled = true;
      if (healthTimer) { clearInterval(healthTimer); healthTimer = undefined; }
      settleError(new Error('Lark long connection stopped'));
      client.close({ force: true });
      agent?.destroy();
    },
  };
};
