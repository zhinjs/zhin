/**
 * Shared side event (notice / request / meta) normalization for OneBot-family adapters
 * (OneBot 11/12, NapCat, icqq, QQ): raw platform events → canonical Endpoint events.
 * @module @zhin.js/adapter/onebot
 */
export * from './maps.js';
export * from './normalize.js';
export * from './dispatch.js';
export * from './reactions.js';
export type { OneBotLikeNotice, OneBotLikeRequest, OneBotLikeSystemEvent } from './events.js';
export * from './connection-health.js';
