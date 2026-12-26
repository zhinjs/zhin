// Types
export * from "./types.js";
export {
  AGENT_COLLABORATION_RPC,
  ENDPOINT_RPC,
  CONSOLE_EVENT_RECOVERY_GAP_EVENT,
  ENDPOINT_MANAGEMENT_CAPABILITIES,
  INBOX_RPC,
  SIDE_EVENT_PUSH,
  SIDE_EVENT_RPC,
  parseConsoleInboxEvent,
  type ConsoleEngagementDetail,
  type ConsoleEngagementSummary,
  type ConsoleVenueDefinition,
  type ConsoleInboxEvent,
  type ConsoleInboxEventKind,
  type ConsoleInboxMessageRow,
  type ConsoleInboxNoticeRow,
  type ConsoleInboxNoticesQuery,
  type ConsoleInboxNoticesResult,
  type ConsoleInboxRequestRow,
  type ConsoleEndpointPhase,
  type ConsoleEndpointSummary,
  type ConsoleEventActor,
  type ConsoleEventChannel,
  type ConsoleEventParent,
  type EndpointManagementCapability,
  parseConsoleSseFrame,
  type ConsoleEventDelivery,
  type ConsoleEventData,
  type ConsoleEndpointEventData,
  type ConsoleEventEnvelope,
  type ConsoleEventHistoryPage,
  type ConsoleEventHistoryQuery,
  type ConsoleEventPayloadMap,
  type ConsoleMessageEventData,
  type ConsoleNoticeEventData,
  type ConsoleRequestEventData,
  type KnownConsoleEventType,
  type KnownConsoleEventEnvelope,
  type ParsedConsoleSseFrame,
  type ConsoleLocale,
} from "@zhin.js/console";

export {
  fetchConsoleEventHistory,
  type FetchConsoleEventHistoryOptions,
} from './console-events.js';

// Media URL resolution
export { resolveMediaSrc, pickMediaRawUrl, type MediaKind } from "./mediaSrc.js";

// Safe rich message rendering (Markdown + code blocks; no raw HTML execution)
export {
  MarkdownContent,
  CodeBlock,
  type MarkdownContentProps,
} from "./message-content/MarkdownContent.js";
export {
  parseMarkdown,
  parseMarkdownInline,
  highlightCodeLine,
  isSafeMarkdownHref,
  safeMarkdownImageSrc,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownListItem,
  type CodeToken,
  type CodeTokenKind,
} from "./message-content/markdown.js";

// Segment IM visibility (inbox vs agent panel)
export { segmentsForImDelivery, segmentsForAgentPanel } from "./segments.js";

// Owner-scoped Console client and application registry
export {
  ConsoleApp,
  createConsoleApp,
  type AddRouteInput,
  type AddToolInput,
  type ConsoleRouteRecord,
  type RouteTreeNode,
  type ToolTreeNode,
  type SidebarRenderer,
  type ToolbarRenderer,
  type ConsoleRouteRenderer,
} from "./app.js";
export {
  ConsoleClient,
  createConsoleClient,
  type ConsoleClientOptions,
} from './console-client.js';
export {
  ConsoleClientProvider,
  useConsoleClient,
  useOptionalConsoleClient,
  type ConsoleClientProviderProps,
} from './console-client-context.js';

// Owner-scoped REST/SSE transport
export * from "./transport/index.js";

export {
  createRegistryStore,
  useRegistry,
  type RegistryStore,
} from "./store/createRegistryStore.js";

export { cn } from "./console-utils/cn.js";

export {
  apiFetch,
  consoleRpc,
  getApiBase,
  getToken,
  handleUnauthorized,
  pluginRpc,
  PluginRpcError,
  resolveApiUrl,
} from "./console-utils/remoteApi.js";

// Data, locale and plugin ID helpers for plugin pages (ADR 0063 D14).
export { resolveAdapterConsolePluginId, resolvePluginId, resolveSyncPluginId, type ResolvePluginIdOptions } from './ui/plugin-id.js';
export {
  usePluginRpc,
  usePluginData,
  useRpcResource,
  type RpcResource,
  type RpcResourceState,
  type RpcResourceOptions,
  type UsePluginRpcOptions,
  type UsePluginDataOptions,
} from './ui/rpc.js';
export { formatClock } from './ui/intl.js';
// Deprecated 中文原文为键的页面文案 API，保留给第三方插件页面（新代码用 useTranslations）。
export { useLocale, detectLocale, translate, type PluginUiText } from './ui/locale.js';
export { KIT_MESSAGES } from './ui/kit-messages.js';
export {
  DEFAULT_INTL_LOCALE,
  INTL_BUILTIN_LOCALES,
  IntlProvider,
  canonicalizeLocale,
  createFormatter,
  createTranslator,
  formatMessage,
  resolveLocaleChain,
  useCurrentLocale,
  useFormatter,
  useTranslations,
  type IntlFormatter,
  type IntlLocaleLoader,
  type IntlLocaleLoaderMap,
  type IntlLocaleMessagesMap,
  type IntlMessageTree,
  type IntlMessageValue,
  type IntlMessageValues,
  type IntlNamespaceKeyOf,
  type IntlNestedKeyOf,
  type IntlProviderProps,
  type IntlSubtreeAt,
  type IntlTranslator,
} from './ui/intl.js';

// Declarative page renderer on @zhin.js/ui (ADR 0063 P2).
export {
  DECLARATIVE_PAGE_CAPABILITIES,
  createDeclarativePage,
  DeclarativePageView,
  DataTable,
  formatTableCsv,
  formatTableJson,
  type ExportCsvColumn,
  type DataTableProps,
  type DataTableColumn,
  type DataTableBatchAction,
  type DataTableRowAction,
  type DeclarativePageSpec,
  type DeclarativePageContext,
  type DeclarativePageComponentProps,
  type DeclarativeBadgeSpec,
  type DeclarativeBadgeTone,
  type DeclarativeButtonVariant,
  type DeclarativeStatSpec,
  type DeclarativeActionSpec,
  type DeclarativeActionFieldSpec,
  type DeclarativeActionResultSpec,
  type DeclarativeColumnSpec,
  type DeclarativeColumnType,
  type DeclarativeBatchActionSpec,
  type DeclarativeRowActionSpec,
  type DeclarativeSectionSpec,
  type DeclarativeValueExpr,
  type DeclarativeI18nText,
} from './declarative/index.js';
export {
  ConversationPicker,
  ConversationLabel,
  filterConversationOptions,
  type ConversationPickerProps,
  type ConversationLabelProps,
  type ConversationOption,
} from './ui/conversation-picker.js';
export {
  useConversationDirectory,
  useSharedConversationDirectory,
  ConversationDirectoryContext,
  buildConversationDirectory,
  parseConversationAddress,
  serializeConversationAddress,
  conversationAddressKey,
  conversationKindLabel,
  formatConversationLabel,
  endpointShortName,
  type ConversationAddress,
  type ConversationKind,
  type ConversationDirectory,
  type ConversationDirectoryAccount,
  type ConversationDirectoryEntry,
  type ConversationDescription,
  type ConversationDirectoryState,
} from './ui/conversation-directory.js';
export {
  ADAPTER_CONSOLE_PAGE_CAPABILITIES,
  AdapterConsolePage,
  AdapterAccountEditor,
  AdapterAccountsProvider,
  createAdapterConsolePage,
  useAdapterAccounts,
  type AdapterAccountRow,
  type AdapterAccounts,
  type AdapterAccountsNotice,
  type AdapterConsolePageProps,
  type AdapterConsoleToolbarControls,
} from "./adapter-console/AdapterConsolePage.js";
export {
  AdapterWorkbenchShell,
  AdapterAccountCard,
  AdapterEmptyGuide,
  type AdapterWorkbenchAlert,
  type AdapterWorkbenchShellProps,
  type AdapterAccountCardState,
  type AdapterAccountMetric,
  type AdapterAccountMenuItem,
  type AdapterAccountAction,
  type AdapterAccountCardProps,
  type AdapterEmptyGuideProps,
} from "./adapter-console/AdapterWorkbenchShell.js";
export {
  describePartialEndpointImport,
  useConfiguredEndpointImport,
  type ConfiguredEndpointImportInput,
  type ConfiguredEndpointImportOutcome,
  type ConfiguredEndpointImportRequest,
  type ConfiguredEndpointImporter,
} from "./adapter-console/import-configured.js";
export {
  SecretInput,
  isMaskedSecretValue,
  type SecretInputProps,
} from "./adapter-console/SecretInput.js";
export {
  createCommentReviewPage,
  ReviewResourceList,
  type CommentReviewSpec,
  type ReviewContext,
  type ReviewDraftBase,
  type ReviewEndpointBase,
  type ReviewStatus,
} from './review-console/index.js';

export type {
  AdapterConsoleActionResult,
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleEndpoint,
  AdapterConsoleFieldView,
  AdapterConsoleLoginTask,
  AdapterConsolePageEntry,
  AdapterConsoleStatus,
} from "./adapter-console/types.js";

export {
  fetchConsoleEntries,
  getRegisterFn,
  loadConsoleEntries,
  registerConsolePluginsFromEntries,
  resolveEntryRegister,
  type FetchConsoleEntriesOptions,
  type LoadConsoleEntriesOptions,
} from "./bootstrap/loadConsoleEntries.js";

export { registerWorkroomConsole } from "./workroom/registerWorkroomConsole.js";
export { registerAgentTraceConsole } from "./agent-trace/registerAgentTraceConsole.js";
export { buildWaterfall } from "./agent-trace/traceView.js";
export { default as TraceArchivePage } from "./agent-trace/TraceArchivePage.js";
export {
  default as WorkroomRunsPage,
  useEngagements,
  useEngagementDetail,
  useVenues,
} from "./workroom/WorkroomRunsPage.js";
