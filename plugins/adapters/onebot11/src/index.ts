export {
  buildSendAction,
  buildWsConnectOptions,
  extractQuoteId,
  formatInboundContent,
  formatInboundMetadata,
  formatOutboundSegments,
  getChannelId,
  isMessageEvent,
  isOneBot11BotMentioned,
  mediaRefToOneBotFile,
  onebot11InboundConversation,
  resolveOneBot11Config,
  senderDisplayName,
  senderNickname,
  senderUserId,
  type OneBot11ActionRequest,
  type OneBot11ActionResponse,
  type OneBot11ConfigBase,
  type OneBot11EndpointConfig,
  type OneBot11Event,
  type OneBot11Segment,
  type OneBot11Sender,
  type OneBot11WireSegment,
  type OneBot11WsConfig,
  type OneBot11WssConfig,
  type ResolvedOneBot11Config,
} from './protocol.js';

export {
  OneBot11WsEndpoint,
  type OneBot11WsEndpointOptions,
} from './ws-endpoint.js';

export {
  OneBot11WssEndpoint,
  type OneBot11WssEndpointOptions,
} from './wss-endpoint.js';

export type { OneBot11WsSocket, OneBot11WsCreateOptions } from './ws-types.js';

export {
  createOneBot11Rpc,
  type OneBot11Rpc,
  type OneBot11RpcOptions,
  decodeWsPayload,
} from './ws-transport.js';

export { verifyOneBotAccessToken } from './wss-auth.js';

export {
  Onebot11Client,
  type Onebot11ClientEventMap,
} from './client.js';

export type {
  OneBotV11ActionUrlResolver,
  OneBotV11AdapterConfig as ImHelperOneBotV11AdapterConfig,
  OneBotV11AdapterConfig as OneBotV11ClientConfig,
  OneBotV11Call,
  OneBotV11Event as ImHelperOneBotV11Event,
  OneBotV11Response,
} from '@imhelper/onebot-v11';
export { ProtocolError } from '@imhelper/onebot-v11';
export type { ProtocolErrorKind, ProtocolErrorOptions } from 'imhelper';
export { Onebot11Adapter } from './adapter.js';
