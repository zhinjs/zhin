/**
 * Adapter authoring contracts and platform-neutral Endpoint capabilities.
 * @module @zhin.js/adapter
 */
/** @internal 适配器 projection（AdapterIndex），框架内部机制，不承诺不 break。 */
export * from './adapter-index.js';
/** @public 用户侧创作面：`defineAdapter`（`adapters/` 约定目录默认导出，承诺 semver）。 */
export * from './definition.js';
/** @public ADR 0044 capability profile spec, resolution and `TurnCapabilities`. */
export * from './capability-profile.js';
export { endpointEventGatewayToken } from './endpoint.js';
export type { EndpointReceipt, EndpointEventGateway, EndpointEventEmitter } from './endpoint.js';
export type { EndpointIdentity, EndpointEvent, EndpointEventSink, EndpointHandoff, EndpointIncomingMessage, EndpointConversation, EndpointSendRequest, EndpointSendPart, EndpointSendResult, EndpointTransportState, EndpointConnectionIssue, PlatformEvent } from './endpoint-contract.js';
/** @internal Process-level Peer Registry (framework mechanism, no semver promise). */
export * from './peer-registry.js';
export * from './endpoint-configuration.js';
export * from './endpoint-commands.js';
export * from './adapter-console-rpc.js';
export * from './adapter-notify.js';
export * from './endpoint-lifecycle.js';
export * from './endpoint-management.js';
export * from './endpoint-control.js';
export * from './endpoint-content.js';
export * from './endpoint-inbound-media.js';
/** @public Per-conversation narrowing of native buttons declared by an Endpoint. */
export type { EndpointInteractiveLimits, EndpointInteractiveLimitsResolver } from './endpoint-interactive.js';
export * from './endpoint-stream.js';
export * from './endpoint-profile.js';
/** @public Sender / conversation avatar address helpers. */
export * from './avatar.js';
/** @public ADR 0058 login declaration and Endpoint login control port. */
export * from './login-capability.js';
export * from './endpoint-client.js';
export * from './provider.js';
export { default } from './provider.js';

export * from './adapter.js';
export * from './adapter-types.js';
/** @public #1250: `zhin.config.yml` account entries versus persisted accounts. */
export * from './endpoint-config-drift.js';
export { endpointSpec, createEndpointSpecification, isEndpoint } from './endpoint-specification.js';
export type { Endpoint, EndpointSpecification, EndpointHooks } from './endpoint-specification.js';

export { consoleAccountTarget, ownedConsoleAdapter, mutateConsoleAdapter, prepareConsoleAdapterMutation, type AdapterConsoleMutation, type AdapterConsoleConfigAction } from './adapter-runtime-console.js';

/** @internal Shared request ownership for protocol Clients, without connection/reconnect policy. */
export { createPendingRpc } from './pending-rpc.js';
export type { PendingRpc, PendingRpcOptions, PendingRpcRequest, PendingRpcEnvelope, PendingRpcTransport } from './pending-rpc.js';

export { promoteInboundMessagePayload, extractReplyIdFromSegment, extractMentionTargetFromSegment } from './inbound-promotion.js';
/** @public Canonical side event name parts, shared by Core and platform event mappings. */
export { composeSideEventName, parseSideEventName, senderFromId, sideEventConversation, type SideEventParts } from './side-event-parts.js';
export { InboundDeduper, InboundMessageDeduper, type InboundDeduperOptions, type InboundMessageDeduperOptions } from './inbound-deduper.js';
export { TtlLookupCache, type TtlLookupCacheOptions } from './ttl-lookup-cache.js';
