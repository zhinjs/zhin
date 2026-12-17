export {
  SatoriOpcode,
  buildWsUrl,
  callSatoriApi,
  extractCreatedMessageId,
  decodeSatoriContent,
  formatInboundContent,
  formatSatoriOutbound,
  inboundSatoriSegments,
  isMessageEvent,
  mapSatoriFriendRequest,
  normalizeSatoriGuildRoles,
  readSatoriFriend,
  satoriFriendApproveParams,
  satoriReactionParams,
  mapGuildEmojiNotice,
  mapSatoriReactionNotice,
  satoriMessageCreateParams,
  withSatoriReferrer,
  isPrivateChannel,
  resolveInboundSender,
  resolveSatoriConfig,
  satoriInboundConversation,
  type ResolvedSatoriWebhookConfig,
  type ResolvedSatoriWsConfig,
  type SatoriEndpointConfig,
  type SatoriApiOptions,
  type SatoriApiRequest,
  type SatoriChannel,
  type SatoriEmoji,
  type SatoriEventBody,
  type SatoriFriend,
  type SatoriFriendRequestActions,
  type SatoriGuildMember,
  type SatoriGuildRole,
  type SatoriReactionMethod,
  type SatoriLogin,
  type SatoriMessage,
  type SatoriSignal,
  type SatoriUser,
  type SatoriWireSegment,
} from './protocol.js';

export {
  SatoriWebhookEndpoint,
  SatoriWsEndpoint,
  type CreateSatoriWebSocket,
  type SatoriApiCaller,
  type SatoriWebhookEndpointOptions,
  type SatoriWsEndpointOptions,
  type SatoriWsSocket,
} from './endpoint.js';

export {
  handleSatoriWebhookRequest,
  registerSatoriWebhookRoutes,
  resolveSatoriOpcode,
  verifySatoriToken,
  type SatoriWebhookHandler,
} from './webhook.js';

export {
  WS_OPEN,
  defaultCreateWebSocket,
} from './ws.js';

export {
  SatoriClient,
  type SatoriClientEventMap,
} from './client.js';

export type {
  SatoriAdapterConfig as ImHelperSatoriAdapterConfig,
  SatoriAdapterConfig as SatoriV1ClientConfig,
  SatoriActionUrlResolver,
  SatoriCall,
  SatoriV1Event,
} from '@imhelper/satori-v1';
/** 1.0.7 起这就是响应体 T 的别名，1.0.10 不再从 SDK 导出。 */
export type SatoriV1Response<T = unknown> = T;
export { ProtocolError } from '@imhelper/satori-v1';
export type { ProtocolErrorKind, ProtocolErrorOptions } from 'imhelper';
export { SatoriAdapter } from './adapter.js';
