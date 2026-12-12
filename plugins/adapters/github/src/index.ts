export {
  buildChannelId,
  enrichInboundContent,
  formatInboundContent,
  formatNotification,
  formatOutboundBody,
  normalizeWebhookPath,
  parseChannelId,
  parseIssueCommentInbound,
  parsePrReviewCommentInbound,
  parsePrReviewInbound,
  resolveGithubConfig,
  shouldAutoReplyRepo,
  verifyWebhookSignature,
  type GithubEndpointConfig,
  type GithubInboundComment,
  type GithubWireSegment,
  type ResolvedGithubConfig,
} from './protocol.js';

export * from './types.js';

export {
  GhClient,
  type AppAuth,
  type GhClientOptions,
  type GitHubBotIdentity,
  type GitHubCommitAuthor,
  type GitHubInstallationRepoSummary,
  type GitHubInstallationSummary,
  type GitHubInstallationTokenStatus,
  type GitHubRateLimitSnapshot,
} from './gh-client.js';
export type { GithubClientEventMap } from './client.js';
export {
  WorkspaceManager,
  assertRepoFullName,
  assertGitRefName,
  scanManagedWorkspaces,
  type ManagedWorkspaceRepo,
} from './workspace-manager.js';
export {
  parseMessageChannel,
  issueBranchName,
  resolveWorkspaceBranch,
  formatChannelContext,
} from './github-channel-context.js';

export {
  GithubEndpoint,
  defaultCreateClient,
  type GithubEndpointOptions,
} from './endpoint.js';

export {
  GITHUB_OAUTH_USERS_TABLE,
  GITHUB_OAUTH_USERS_SCHEMA,
  defineGithubOauthUsersTable,
  lookupGithubOauthAccessToken,
} from './oauth-users.js';

export {
  registerGithubWebhookRoutes,
  handleGithubWebhookRequest,
  dispatchGithubWebhookPayload,
  type GithubWebhookHandler,
  type GithubWebhookEventRecord,
  type GithubWebhookOutcome,
} from './webhook.js';
export { GithubAdapter } from './adapter.js';
export { githubConsoleSpec } from './console-spec.js';
export {
  createGithubConsoleRpc,
  type GithubWorkbenchResponse,
  type GithubEndpointWorkbenchView,
  type GithubSubscriptionSummary,
  type GithubOAuthUserSummary,
} from './console.js';
