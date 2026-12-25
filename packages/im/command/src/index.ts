/**
 * Command authoring contracts, parameter schemas, and permit helpers.
 * @module @zhin.js/command
 */
/** @internal Runtime command projection. */
export * from './command-index.js';
/** @public Command authoring contract and `defineCommand`. */
export * from './definition.js';
export * from './permission-explanation.js';
/** @internal Which command threw, for the inbound runtime's log. */
export { commandFailureOf, type CommandFailure } from './command-failure.js';
/** @public Sender-facing command refusal turned into the command's reply. */
export { UserFacingError, isUserFacingError, userFacingErrorText, userFacingRefusalReason } from './user-facing-error.js';
export {
  CONVERSATION_MANAGER_PERMIT,
  canManageConversation,
  describeConversationManagerDenial,
  assertBuiltinPermits,
  checkBuiltinPermit,
  checkBuiltinPermitList,
  isBuiltinPermit,
  removedPermitReplacement,
  parsePermitName,
  type ParsedPermit,
  type PermitKind,
} from './permit.js';
export {
  bindCommandSource,
  CommandPathSyntaxError,
  commandFeatureId,
  type BoundCommandSource,
  default as commandFeature,
} from './provider.js';
export { default } from './provider.js';

export type { CommandValidationIssue, CommandValidationIssueCode } from './arguments.js';
