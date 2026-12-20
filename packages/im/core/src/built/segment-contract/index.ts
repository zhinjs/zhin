export type {
  Segment,
  SegmentBase,
  MediaRef,
  TextSegment,
  MentionSegment,
  ImageSegment,
  AudioSegment,
  VideoSegment,
  FileSegment,
  ReplySegment,
  ForwardSegment,
  ShareSegment,
  FaceSegment,
  DiceSegment,
  RpsSegment,
} from './types.js';
export {
  mediaRefSchema,
  textSegmentSchema,
  mentionSegmentSchema,
  imageSegmentSchema,
  audioSegmentSchema,
  videoSegmentSchema,
  fileSegmentSchema,
  replySegmentSchema,
  forwardSegmentSchema,
  faceSegmentSchema,
  diceSegmentSchema,
  rpsSegmentSchema,
  shareSegmentSchema,
  canonicalSegmentSchema,
  segmentArraySchema,
} from './validate.js';
export { assertCanonicalSegments, isCanonicalSegment } from './assert.js';
export {
  mediaRefJsonSchema,
  outboundSegmentJsonSchema,
  aiOutboundJsonSchema,
  buildAiOutboundJsonSchema,
  AI_OUTBOUND_SEGMENT_TYPES,
  DEFAULT_AI_OUTBOUND_SEGMENT_TYPES,
  STRICT_OUTBOUND_SEGMENT_TYPES,
  type AiOutboundSegmentType,
  type AiSegmentExtension,
  type AiSegmentExtensions,
  type AiOutboundSegmentProfile,
  type AiReactionProfile,
} from './json-schema.js';
export { segmentsForImDelivery } from './delivery.js';
export {
  OUTBOUND_SEGMENT_CATALOG,
  OUTBOUND_SEGMENT_TYPES,
  isOutboundSegmentType,
  type OutboundSegmentCapability,
  type OutboundSegmentCatalogEntry,
  type OutboundSegmentType,
} from './catalog.js';
export {
  isMediaRef,
  collectSegmentMedia,
  type SegmentMediaRef,
} from './media.js';
export { createImageSegment } from './image.js';
export { formatSegmentPreview } from './preview.js';
export { segmentsToPlainText } from './text.js';
export { readMentionTarget, readMentionName, readMentionSegmentTarget } from './mention.js';
export { segmentFallbackText, segmentsFallbackText, type SegmentFallbackTextOptions } from './fallback-text.js';
export { degradeUnsupportedSegments, type DegradeSegmentsOptions, type DegradedSegments } from './degrade.js';
