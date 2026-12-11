/**
 * Phase 4B — First-class TurnSuspension, lane-releasing TurnContinuationStore,
 * inbound continuation router, and TurnCheckpointStore bridge.
 *
 * @module @zhin.js/agent/suspension
 */

export {
  DEFAULT_CONTINUATION_TTL_MS,
  PROMPT_ID_PREFIX,
  canonicalSuspensionJson,
  computeSuspensionPayloadHash,
  generatePromptId,
} from './types.js';
export type {
  CancelContinuationFailureReason,
  CancelContinuationResult,
  ContinuationPersistenceAdapter,
  HydrateContinuationsResult,
  ResolveContinuationFailureReason,
  ResolveContinuationResult,
  ResolveTurnContinuationInput,
  SuspendTurnInput,
  SuspensionPayloadHashInput,
  TurnContinuation,
  TurnContinuationActorKind,
  TurnContinuationResolution,
  TurnContinuationResolutionSource,
  TurnContinuationStatus,
  TurnContinuationStoreOptions,
  TurnSuspension,
  TurnSuspensionKind,
  TurnSuspensionOption,
} from './types.js';

export {
  AGENT_TURN_CONTINUATION_MODEL,
  AGENT_TURN_CONTINUATION_TABLE,
  DatabaseContinuationPersistenceAdapter,
  InMemoryContinuationPersistenceAdapter,
  TurnContinuationStore,
} from './continuation-store.js';

export {
  buildResumeTurnDescriptor,
  matchInboundContinuation,
} from './suspension-router.js';
export type {
  InboundContinuationDecision,
  MatchInboundContinuationInput,
  MatchInboundContinuationResult,
  MatchInboundRejectionReason,
  ResumeTurnDescriptor,
} from './suspension-router.js';

export {
  createCheckpointContinuationBridge,
} from '../turn/turn-checkpoint-store.js';
export type {
  BridgeCheckpointInput,
  BridgeResolveResult,
  CheckpointContinuationBridge,
  ContinuationStoreBridgePort,
} from '../turn/turn-checkpoint-store.js';
