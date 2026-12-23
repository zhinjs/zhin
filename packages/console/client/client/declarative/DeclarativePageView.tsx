/**
 * `DeclarativePageView` — the renderer of page blueprints (`definePageBlueprint()` /
 * `createDeclarativePage()`), on `@zhin.js/ui` (ADR 0063 P2).
 *
 * It renders only content blocks. Title, description, the actions without a form, status badges
 * and the refresh control go to the page shell (`usePageChrome`); without a shell (an older
 * Console) the page draws that header itself.
 */
import type { ConsoleLocale } from '@zhin.js/console';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Grid,
  Section,
  ContentStack,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FormField,
  Input,
  KeyValueList,
  MediaPreview,
  RefreshControl,
  StatCard,
  StatGrid,
  ProgressMeter,
  RecordCard,
  Sparkline,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Timeline,
  usePageChrome,
  type ContentTone,
  type RefreshControlProps,
} from '@zhin.js/ui';
import { pluginRpc } from '../console-utils/remoteApi.js';
import { resolveMediaSrc } from '../mediaSrc.js';
import { CommentReviewSession } from '../review-console/CommentReviewPage.js';
import { ConversationDirectoryContext, useConversationDirectory } from '../ui/conversation-directory.js';
import { ConversationPicker } from '../ui/conversation-picker.js';
import { useTranslations, type IntlTranslator } from '../ui/intl.js';
import { mergeKitLocaleMessages } from '../ui/kit-messages.js';
import { resolveSyncPluginId } from '../ui/plugin-id.js';
import { usePluginRpc } from '../ui/rpc.js';
import {
  ActionButton,
  CheckboxChoices,
  ChoiceSelect,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  NoticeBlock,
  RadioChoices,
  RendererPage,
  SegmentedChoices,
  SwitchRow,
  ToneBadge,
  buttonVariantFor,
  isDangerVariant,
  resolveConfirmMessage,
} from '../renderer/kit.js';
import { DataTable, rowKeyOf, type DataTableColumn } from './DataTable.js';
import {
  CODE_KEY_PATTERN,
  buildDeclarativeBlueprint,
  classifySemanticStatus,
  coerceDeclarativeSpec,
  evaluateDeclarativeExpr,
  formatError,
  isDeclarativeValueExpr,
  isEntryMuted,
  pickText,
  resolveBadgeTone,
  resolveDataPath,
  resultSpecRendersMessage,
  specUsesConversations,
  type BadgeTone,
  type DeclarativeActionFieldSpec,
  type DeclarativeActionResultSpec,
  type DeclarativeActionSpec,
  type DeclarativeBatchActionSpec,
  type DeclarativeI18nText,
  type DeclarativePageComponentProps,
  type DeclarativePageContext,
  type DeclarativePageSpec,
  type DeclarativeRowActionSpec,
  type DeclarativeSectionSpec,
} from './model.js';
import {
  CopyValueButton,
  JsonValue,
  guessImageFilename,
  renderSmartValue,
  splitTechnicalFields,
  triggerImageDownload,
  type CopyState,
} from './values.js';

/** What the renderer supports; hosts feature-detect it (`DeclarativePageView.capabilities`). */
export const DECLARATIVE_PAGE_CAPABILITIES = Object.freeze({ pageChrome: true } as const);

interface InlineActionResult {
  readonly result: Record<string, unknown>;
  readonly tone: BadgeTone;
  readonly message?: string;
}

type Tone = 'info' | 'success' | 'warning' | 'danger';

const contentTone = (tone: BadgeTone | 'primary' | 'default' | undefined): ContentTone =>
  tone === 'danger' || tone === 'warning' || tone === 'success' || tone === 'primary' ? tone : 'neutral';

/** Phones show dialogs as bottom drawers of the full width; below the cap the drawer fills the screen. */
const actionDialogStyle = (hasConversation: boolean): React.CSSProperties =>
  ({ maxWidth: hasConversation ? '42rem' : '32rem', marginInline: 'auto' });

const GLASS_CARD_CLASS = 'console-glass-card rounded-[var(--console-radius-3)] border border-border overflow-hidden';
const GLASS_PANEL_CLASS = 'console-glass-card rounded-[var(--console-radius-3)] border border-border p-4 sm:p-5 overflow-hidden';
const GLASS_TABLE_CONTAINER_CLASS =
  'console-glass-card rounded-[var(--console-radius-3)] border border-border p-4 sm:p-5 overflow-hidden [&_table]:w-full [&_thead]:bg-background/55 [&_thead]:backdrop-blur-md [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-foreground/[0.07] [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-foreground/[0.03] dark:[&_tbody_tr:hover]:bg-white/[0.03] [&_td]:tabular-nums';
const GLASS_RECORD_WRAPPER_CLASS =
  'console-glass-card rounded-[var(--console-radius-3)] border border-border overflow-hidden transition-all duration-200 hover:-translate-y-[1px] [&>[data-slot=record-card]]:border-0 [&>[data-slot=record-card]]:bg-transparent [&>[data-slot=record-card]]:shadow-none';
const GLASS_STAT_WRAPPER_CLASS =
  '[&_[data-slot=stat-card]]:rounded-[var(--console-radius-3)] [&_[data-slot=stat-card]]:backdrop-blur-xl [&_[data-slot=stat-card]]:transition-all [&_[data-slot=stat-card]]:duration-200 [&_.console-stat-value]:tabular-nums';

function useCopyState(): CopyState {
  const [copiedKey, setCopiedKey] = useState('');
  const onCopy = useCallback((key: string, text: string) => {
    try {
      void globalThis.navigator?.clipboard?.writeText?.(text);
    } catch {
      // clipboard unavailable (insecure context, tests)
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(previous => (previous === key ? '' : previous)), 1_800);
  }, []);
  return useMemo(() => ({ copiedKey, onCopy }), [copiedKey, onCopy]);
}

/** Inline answer of an action with a `result` spec, rendered under its form. */
function ActionInlineResult({ name, spec, result, fallbackTone = 'neutral', message, locale, t, onDismiss }: {
  readonly name: string;
  readonly spec: DeclarativeActionResultSpec;
  readonly result: Record<string, unknown>;
  readonly fallbackTone?: BadgeTone;
  readonly message?: string;
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
  readonly onDismiss: () => void;
}) {
  const tone = spec.tone === undefined ? fallbackTone : resolveBadgeTone(spec.tone, result, locale, t);
  const title = spec.title === undefined
    ? undefined
    : isDeclarativeValueExpr(spec.title)
      ? evaluateDeclarativeExpr(spec.title, result, locale, t)
      : pickText(spec.title, locale, t);
  const noticeTone: Tone = tone === 'danger' || tone === 'warning' || tone === 'success' ? tone : 'info';
  return (
    <div data-action-result={name}>
      <NoticeBlock tone={noticeTone} onDismiss={onDismiss} dismissLabel={t('关闭')}>
        <ContentStack gap="tight">
          {title !== undefined ? <ToneBadge tone={tone}>{title}</ToneBadge> : null}
          {message && !resultSpecRendersMessage(spec) ? <span data-action-result-message="">{message}</span> : null}
          {spec.entries && spec.entries.length > 0 ? (
            <KeyValueList
              columns={1}
              items={spec.entries.map((entry, index) => ({
                key: String(index),
                label: pickText(entry.label, locale, t),
                value: evaluateDeclarativeExpr(entry.value, result, locale, t),
              }))}
            />
          ) : null}
        </ContentStack>
      </NoticeBlock>
    </div>
  );
}

export function DeclarativePageView<TData = Record<string, unknown>>({
  spec: rawSpec,
  pageProps,
}: {
  readonly spec: DeclarativePageSpec<TData>;
  readonly pageProps?: DeclarativePageComponentProps;
}) {
  // Blueprints may arrive as the page function itself (`definePageBlueprint` returns a function
  // carrying the blueprint as own properties).
  const reviewSpec =
    rawSpec && (typeof rawSpec === 'object' || typeof rawSpec === 'function') && (rawSpec as unknown as { reviewSpec?: unknown }).reviewSpec != null
      ? (rawSpec as unknown as { reviewSpec: unknown }).reviewSpec
      : undefined;
  const {
    usesConversations,
    conversations,
    pluginId,
    resolvedTitle,
    description,
    chromeActions,
    refreshSpec,
    chromeDeps,
    pageContent,
  } = useDeclarativePageContent({
    spec: rawSpec,
    pageProps,
    enabled: !reviewSpec,
  });
  if (reviewSpec) {
    return <CommentReviewSession spec={reviewSpec as never} />;
  }
  const page = pageProps?.embedded === true ? (
    <EmbeddedDeclarativePage
      pluginId={pluginId}
      chromeActions={chromeActions}
      refreshSpec={refreshSpec}
      toolbar={pageProps.toolbar}
    >
      {pageContent}
    </EmbeddedDeclarativePage>
  ) : (
    <HostedDeclarativePage
      pluginId={pluginId}
      title={resolvedTitle}
      description={description}
      chromeActions={chromeActions}
      refreshSpec={refreshSpec}
      chromeDeps={chromeDeps}
    >
      {pageContent}
    </HostedDeclarativePage>
  );
  return usesConversations
    ? <ConversationDirectoryContext.Provider value={conversations}>{page}</ConversationDirectoryContext.Provider>
    : page;
}

/** @internal Exported for tests. */
export function EmbeddedDeclarativePage({
  pluginId,
  chromeActions,
  refreshSpec,
  toolbar,
  children,
}: {
  readonly pluginId?: string;
  readonly chromeActions?: React.ReactNode;
  readonly refreshSpec: RefreshControlProps;
  readonly toolbar?: DeclarativePageComponentProps['toolbar'];
  readonly children?: React.ReactNode;
}) {
  const toolbarNode = toolbar
    ? toolbar({
        refresh: async () => Boolean(await refreshSpec.onRefresh()),
        refreshing: Boolean(refreshSpec.refreshing),
        refreshProps: refreshSpec,
        actions: chromeActions,
      })
    : (
      <ContentStack direction="row" gap="tight" justify="end" align="center" data-embedded-toolbar="">
        <RefreshControl {...refreshSpec} />
        {chromeActions}
      </ContentStack>
    );
  return (
    <div
      data-zhin-renderer-page=""
      data-page-chrome="embedded"
      data-zhin-plugin-id={pluginId}
      className="console-cq console-content-stack is-gap-section"
    >
      {toolbarNode != null && toolbarNode !== false ? toolbarNode : null}
      {children}
    </div>
  );
}

/** @internal Exported for tests. */
export function HostedDeclarativePage({
  pluginId,
  title,
  description,
  chromeActions,
  refreshSpec,
  chromeDeps,
  children,
}: {
  readonly pluginId?: string;
  readonly title: string;
  readonly description?: string;
  readonly chromeActions?: React.ReactNode;
  readonly refreshSpec: RefreshControlProps;
  readonly chromeDeps: readonly unknown[];
  readonly children?: React.ReactNode;
}) {
  const latestChrome = useRef({ actions: chromeActions, refresh: refreshSpec });
  latestChrome.current = { actions: chromeActions, refresh: refreshSpec };
  const stableActions = useMemo(() => latestChrome.current.actions, chromeDeps);
  const updatedAt = refreshSpec.updatedAt instanceof Date ? refreshSpec.updatedAt.getTime() : refreshSpec.updatedAt;
  const stableRefresh = useMemo<RefreshControlProps>(() => ({
    ...latestChrome.current.refresh,
    onRefresh: () => latestChrome.current.refresh.onRefresh(),
    ...(latestChrome.current.refresh.onAutoRefresh
      ? { onAutoRefresh: () => (latestChrome.current.refresh.onAutoRefresh ?? latestChrome.current.refresh.onRefresh)?.() }
      : {}),
    ...(latestChrome.current.refresh.onIntervalChange
      ? { onIntervalChange: (value: number) => latestChrome.current.refresh.onIntervalChange?.(value) }
      : {}),
  }), [updatedAt, refreshSpec.intervalMs, refreshSpec.refreshing]);
  // When a shell PageChromeProvider is active (e.g. PluginDetailPage), report chrome directly
  // and render content without a redundant nested <PageShell>.
  const hosted = usePageChrome({
    title,
    description,
    actions: stableActions,
    refresh: stableRefresh,
  });
  return hosted ? (
    <div
      data-zhin-renderer-page=""
      data-page-chrome="shell"
      data-zhin-plugin-id={pluginId}
      className="console-cq console-content-stack is-gap-section"
    >
      {children}
    </div>
  ) : (
    <RendererPage
      title={title}
      description={description}
      actions={chromeActions}
      chromeDeps={chromeDeps}
      refresh={refreshSpec}
      data-zhin-plugin-id={pluginId}
    >
      {children}
    </RendererPage>
  );
}

interface ExtractedActionPreview {
  readonly imgUrl?: string;
  readonly copyableText?: string;
  readonly structuredData?: unknown;
}

function extractActionResultPreview(resObj: Record<string, unknown> | undefined): ExtractedActionPreview | undefined {
  if (!resObj || typeof resObj !== 'object') return undefined;
  const rawImgUrl =
    (typeof resObj.dataUrl === 'string' && resObj.dataUrl.startsWith('data:image/') ? resObj.dataUrl : undefined) ??
    (typeof resObj.qrDataUrl === 'string' && resObj.qrDataUrl.startsWith('data:image/') ? resObj.qrDataUrl : undefined) ??
    (typeof resObj.imageUrl === 'string' && resObj.imageUrl ? resObj.imageUrl : undefined);
  const imgUrl = rawImgUrl ? resolveMediaSrc(rawImgUrl, 'image') : undefined;
  const copyableText =
    (typeof resObj.shortUrl === 'string' && resObj.shortUrl ? resObj.shortUrl : undefined) ??
    (typeof resObj.url === 'string' && resObj.url ? resObj.url : undefined) ??
    (typeof resObj.text === 'string' && resObj.text ? resObj.text : undefined) ??
    (typeof resObj.output === 'string' && resObj.output ? resObj.output : undefined) ??
    (typeof resObj.result === 'string' && resObj.result ? resObj.result : undefined);
  const structuredData =
    (resObj.output && typeof resObj.output === 'object' ? resObj.output : undefined) ??
    (resObj.result && typeof resObj.result === 'object' ? resObj.result : undefined);
  if (!imgUrl && !copyableText && structuredData === undefined) return undefined;
  return { imgUrl, copyableText, structuredData };
}

/** A form field's starting value from a row: objects (a `DeliveryTarget`) as JSON. */
export function rowFieldValue(row: Readonly<Record<string, unknown>>, field: DeclarativeActionFieldSpec): string {
  const raw = resolveDataPath(row, field.key);
  if (raw === undefined || raw === null || raw === '') return field.defaultValue ?? '';
  if (typeof raw === 'object') return JSON.stringify(raw);
  return String(raw);
}

/**
 * Splits the header actions (no inline form) into buttons and the 「更多」 menu. `overflow` decides
 * when set; otherwise up to two actions stay buttons, and past that only `primary` ones (or the
 * first, when none is).
 */
export function splitHeaderActions<TAction extends { readonly variant?: string; readonly overflow?: boolean }>(
  actions: readonly TAction[],
): { readonly buttons: readonly TAction[]; readonly menu: readonly TAction[] } {
  const auto = actions.filter((a) => a.overflow === undefined);
  const crowded = actions.filter((a) => a.overflow !== true).length > 2;
  const anyPrimary = auto.some((a) => a.variant === 'primary');
  const buttons: TAction[] = [];
  const menu: TAction[] = [];
  for (const action of actions) {
    const inMenu = action.overflow === true
      || (action.overflow === undefined && crowded
        && !(action.variant === 'primary' || (!anyPrimary && action === auto[0])));
    (inMenu ? menu : buttons).push(action);
  }
  return { buttons, menu };
}

interface RowFormState<TData> {
  readonly secKey: string;
  readonly action: DeclarativeRowActionSpec<Record<string, unknown>, TData>;
  readonly row: Record<string, unknown>;
  readonly rowKey: string;
  readonly values: Readonly<Record<string, string>>;
  readonly error?: string;
}

function useDeclarativePageContent<TData = Record<string, unknown>>({
  spec: rawSpec,
  pageProps,
  enabled = true,
}: {
  readonly spec: DeclarativePageSpec<TData>;
  readonly pageProps?: DeclarativePageComponentProps;
  readonly enabled?: boolean;
}) {

  const spec = useMemo(() => coerceDeclarativeSpec(rawSpec), [rawSpec]);
  const catalog = useMemo(() => mergeKitLocaleMessages(spec.dictionary), [spec.dictionary]);
  const t = useTranslations(undefined, catalog);
  const locale = t.locale;
  const rawPluginId = resolveSyncPluginId(pageProps?.pluginId ?? pageProps?.owner ?? spec.pluginId);
  const pluginId = rawPluginId === 'unknown' ? undefined : rawPluginId;
  const statusMethod = spec.statusMethod ?? 'status';
  const defaultPollMs = spec.pollMs === undefined ? 15_000 : (spec.pollMs > 0 ? spec.pollMs : 0);
  // Auto-refresh is driven by the RefreshControl (shell or inline header), not by the RPC hook,
  // so the interval the user picks is the only timer. When an embedded host overrides the toolbar
  // (replacing the inline RefreshControl), fall back to RPC-level polling so auto-refresh continues.
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(defaultPollMs);
  const hasInlineRefresh = !(pageProps?.embedded === true && pageProps?.toolbar);

  const usesConversations = useMemo(() => enabled && specUsesConversations(spec), [enabled, spec]);
  const conversations = useConversationDirectory({ enabled: usesConversations });

  const resource = usePluginRpc<TData>(enabled ? pluginId : undefined, statusMethod, undefined, {
    ...(!hasInlineRefresh && pollIntervalMs > 0 ? { pollMs: pollIntervalMs } : {}),
    isEmpty: spec.isEmpty ?? (() => false),
  });
  const refreshResource = resource.refresh;
  const prevRefreshKeyRef = useRef(pageProps?.refreshKey);
  useEffect(() => {
    if (prevRefreshKeyRef.current === pageProps?.refreshKey) return;
    prevRefreshKeyRef.current = pageProps?.refreshKey;
    if (enabled && pluginId && pageProps?.refreshKey !== undefined) {
      void refreshResource();
    }
  }, [enabled, pluginId, pageProps?.refreshKey, refreshResource]);

  const [notice, setNotice] = useState<{ readonly tone: Tone; readonly message: string } | undefined>();
  const [busyAction, setBusyAction] = useState<string>('');
  const [openModalAction, setOpenModalAction] = useState<string>('');
  const [modalError, setModalError] = useState<string | undefined>();
  const [actionInputs, setActionInputs] = useState<Readonly<Record<string, Readonly<Record<string, string>>>>>({});
  const [actionResults, setActionResults] = useState<Readonly<Record<string, Record<string, unknown>>>>({});
  const [inlineResults, setInlineResults] = useState<Readonly<Record<string, InlineActionResult>>>({});
  const [sectionSelections, setSectionSelections] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [activeTab, setActiveTab] = useState<string>('');
  const [rowForm, setRowForm] = useState<RowFormState<TData> | undefined>();
  const [pendingConfirm, setPendingConfirm] = useState<DeclarativeActionSpec<TData> | undefined>();
  const copy = useCopyState();

  const isModalAction = useCallback(
    (action: DeclarativeActionSpec<TData>) =>
      Boolean(action.fields && action.fields.length > 0 && (action.modal === true || action.display === 'dialog')),
    [],
  );

  const openActionModal = useCallback((action: DeclarativeActionSpec<TData>) => {
    setModalError(undefined);
    setActionResults((prev) => {
      if (!(action.name in prev)) return prev;
      const next = { ...prev };
      delete next[action.name];
      return next;
    });
    setInlineResults((prev) => {
      if (!(action.name in prev)) return prev;
      const next = { ...prev };
      delete next[action.name];
      return next;
    });
    setOpenModalAction(action.name);
  }, []);

  const closeActionModal = useCallback(() => {
    setOpenModalAction('');
    setModalError(undefined);
  }, []);

  useEffect(() => {
    if (!notice || notice.tone === 'danger') return;
    const timer = setTimeout(() => setNotice(undefined), 6_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const notify = useCallback((tone: Tone, message: string) => {
    setNotice({ tone, message });
  }, []);

  const call = useCallback(
    async <TResult = unknown,>(method: string, params?: Readonly<Record<string, unknown>>): Promise<TResult> => {
      if (!pluginId) throw new Error('Plugin ID is not resolved');
      return pluginRpc<TResult>(pluginId, method, params);
    },
    [pluginId],
  );

  const ctx = useMemo<DeclarativePageContext<TData>>(
    () => ({ pluginId: pluginId ?? 'unknown', locale, t, resource, call, refresh: resource.refresh, notify }),
    [pluginId, locale, t, resource, call, notify],
  );

  const runAction = async (action: DeclarativeActionSpec<TData>) => {
    if (!pluginId) return;
    const modal = isModalAction(action);
    const values: Record<string, string> = { ...(actionInputs[action.name] ?? {}) };
    for (const field of action.fields ?? []) {
      if (values[field.key] === undefined && field.defaultValue !== undefined) values[field.key] = field.defaultValue;
      if (field.required && !(values[field.key] ?? '').trim()) {
        const errMsg = `${pickText(field.label, locale, t)} ${t('不能为空')}`;
        if (modal) setModalError(errMsg);
        else notify('danger', errMsg);
        return;
      }
    }
    if (modal) setModalError(undefined);
    setBusyAction(action.name);
    try {
      const payload = typeof action.params === 'function'
        ? action.params(resource.data, values)
        : (action.params ?? (action.fields?.length ? values : undefined));
      const rpcMethod = /[A-Z]/u.test(action.name)
        ? action.name.replace(/[A-Z]/gu, (m) => `-${m.toLowerCase()}`)
        : action.name;
      const res = await call<Record<string, unknown> | undefined>(rpcMethod, payload);
      const answerMessage = res && typeof res === 'object' && typeof res.message === 'string' && res.message ? res.message : undefined;
      const msg = answerMessage
        ?? (action.successMessage ? pickText(action.successMessage, locale, t) : `${pickText(action.label, locale, t)} ${t('已完成')}`);
      const tone: 'success' | 'warning' | 'danger' =
        res && typeof res === 'object' && (res.passed === false || res.decision === 'block')
          ? 'danger'
          : res && typeof res === 'object' && (res.decision === 'review' || res.decision === 'warn')
            ? 'warning'
            : 'success';
      if (action.result) {
        const inlineMessage = answerMessage ?? (action.successMessage ? pickText(action.successMessage, locale, t) : undefined);
        setInlineResults((prev) => ({
          ...prev,
          [action.name]: { result: res && typeof res === 'object' ? res : {}, tone, ...(inlineMessage ? { message: inlineMessage } : {}) },
        }));
        await resource.refresh();
        return;
      }
      const preview = extractActionResultPreview(res && typeof res === 'object' ? res : undefined);
      if (modal) {
        if (preview && res) {
          setActionResults((prev) => ({ ...prev, [action.name]: res }));
          notify(tone, msg);
          await resource.refresh();
          return;
        }
        setActionInputs((prev) => {
          const next = { ...prev };
          delete next[action.name];
          return next;
        });
        setOpenModalAction('');
        setModalError(undefined);
        notify(tone, msg);
        await resource.refresh();
        return;
      }
      if (preview && res) {
        setActionResults((prev) => ({ ...prev, [action.name]: res }));
      }
      notify(tone, msg);
      await resource.refresh();
    } catch (err) {
      const errMsg = formatError(err, t);
      if (modal) setModalError(errMsg);
      else notify('danger', errMsg);
    } finally {
      setBusyAction('');
    }
  };

  const runBatchAction = async (
    secKey: string,
    batchAction: DeclarativeBatchActionSpec<Record<string, unknown>, TData>,
    selectedRows: readonly Record<string, unknown>[],
    selectedKeys: readonly string[],
  ) => {
    setBusyAction(`batch:${secKey}:${batchAction.name}`);
    try {
      if (batchAction.onExecute) {
        await batchAction.onExecute(selectedRows, selectedKeys, ctx);
      } else if (pluginId) {
        const payload = batchAction.params
          ? batchAction.params(selectedRows, selectedKeys, resource.data)
          : { [batchAction.idsParamKey ?? 'ids']: selectedKeys };
        await call(batchAction.name, payload);
      }
      notify('success', batchAction.successMessage
        ? pickText(batchAction.successMessage, locale, t)
        : `${pickText(batchAction.label, locale, t)} (${selectedKeys.length}) ${t('已完成')}`);
      setSectionSelections((prev) => ({ ...prev, [secKey]: [] }));
      await resource.refresh();
    } catch (err) {
      notify('danger', formatError(err, t));
    } finally {
      setBusyAction('');
    }
  };

  const runRowAction = async (
    secKey: string,
    rowAction: DeclarativeRowActionSpec<Record<string, unknown>, TData>,
    row: Record<string, unknown>,
    rk: string,
    values?: Readonly<Record<string, string>>,
  ): Promise<boolean> => {
    setBusyAction(`row:${secKey}:${rowAction.name}:${rk}`);
    try {
      const formValues = values ?? {};
      if (rowAction.onExecute) {
        await rowAction.onExecute(row, rk, ctx, formValues);
      } else if (pluginId) {
        const payload = rowAction.params
          ? rowAction.params(row, rk, resource.data, formValues)
          : { [rowAction.idParamKey ?? 'id']: rk, ...formValues };
        await call(rowAction.name, payload);
      }
      notify('success', rowAction.successMessage
        ? pickText(rowAction.successMessage, locale, t)
        : `${pickText(rowAction.label, locale, t)} ${t('已完成')}`);
      await resource.refresh();
      return true;
    } catch (err) {
      if (values) setRowForm((prev) => (prev ? { ...prev, error: formatError(err, t) } : prev));
      else notify('danger', formatError(err, t));
      return false;
    } finally {
      setBusyAction('');
    }
  };

  const openRowForm = (
    secKey: string,
    rowAction: DeclarativeRowActionSpec<Record<string, unknown>, TData>,
    row: Record<string, unknown>,
    rk: string,
  ) => {
    const values: Record<string, string> = {};
    for (const field of rowAction.fields ?? []) values[field.key] = rowFieldValue(row, field);
    setRowForm({ secKey, action: rowAction, row, rowKey: rk, values });
  };

  const submitRowForm = async () => {
    if (!rowForm) return;
    for (const field of rowForm.action.fields ?? []) {
      if (field.required && !(rowForm.values[field.key] ?? '').trim()) {
        const message = `${pickText(field.label, locale, t)} ${t('不能为空')}`;
        setRowForm((prev) => (prev ? { ...prev, error: message } : prev));
        return;
      }
    }
    setRowForm((prev) => (prev ? { ...prev, error: undefined } : prev));
    const done = await runRowAction(rowForm.secKey, rowForm.action, rowForm.row, rowForm.rowKey, rowForm.values);
    if (done) setRowForm(undefined);
  };

  const dismissPreview = (name: string) => setActionResults((prev) => {
    const next = { ...prev };
    delete next[name];
    return next;
  });

  const renderActionResultPreview = (actionName: string, resObj: Record<string, unknown> | undefined) => {
    const preview = extractActionResultPreview(resObj);
    if (!preview) return null;
    const { imgUrl, copyableText, structuredData } = preview;
    const copyKey = `action-res-${actionName}`;
    return (
      <div data-action-preview={actionName}>
        <Section
          title={t('执行结果预览')}
          actions={<ActionButton label={t('关闭')} variant="ghost" locale={locale} onRun={() => dismissPreview(actionName)} />}
        >
          {imgUrl ? (
            <ContentStack direction="row" gap="tight" align="center">
              <MediaPreview src={imgUrl} alt={actionName} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-download-image=""
                onClick={() => triggerImageDownload(imgUrl, guessImageFilename(imgUrl, actionName))}
              >
                {locale === 'en' ? 'Download Image' : '下载图片'}
              </Button>
              <CopyValueButton copyKey={`${copyKey}-img`} text={imgUrl} copy={copy} t={t} label={t('复制图片数据')} />
            </ContentStack>
          ) : null}
          {copyableText ? (
            <ContentStack direction="row" gap="tight" align="center" justify="between">
              <CodeText>{copyableText}</CodeText>
              <CopyValueButton copyKey={`${copyKey}-txt`} text={copyableText} copy={copy} t={t} />
            </ContentStack>
          ) : null}
          {structuredData !== undefined ? <JsonValue value={structuredData} t={t} /> : null}
        </Section>
      </div>
    );
  };

  const data = resource.data;
  const resolvedTitle = pickText(spec.title, locale, t) || pageProps?.title || 'Plugin';
  const description = spec.description ? pickText(spec.description, locale, t) : undefined;
  const badges = data !== undefined && spec.badges
    ? (typeof spec.badges === 'function' ? spec.badges(data, ctx) : spec.badges)
    : [];
  const stats = data !== undefined && spec.stats
    ? (typeof spec.stats === 'function' ? spec.stats(data, ctx) : spec.stats)
    : [];
  const headerActions = spec.actions?.filter((a) => !a.fields || a.fields.length === 0) ?? [];
  const modalActions = spec.actions?.filter((a) => isModalAction(a)) ?? [];
  // Header order follows the spec; each action is a dialog trigger (with a form) or a direct button.
  const headerItems = spec.actions?.filter((a) => isModalAction(a) || !a.fields || a.fields.length === 0) ?? [];
  const { buttons: headerButtons, menu: headerMenu } = splitHeaderActions(headerItems);
  const formActions = spec.actions?.filter((a) => a.fields && a.fields.length > 0 && !isModalAction(a)) ?? [];
  const activeModalAction = modalActions.find((a) => a.name === openModalAction);

  const renderActionButton = (action: DeclarativeActionSpec<TData>, fallbackVariant: 'soft' | 'outline') => {
    const label = pickText(action.label, locale, t);
    return (
      <ActionButton
        key={action.name}
        label={label}
        icon={action.icon}
        variant={action.variant}
        fallbackVariant={fallbackVariant}
        locale={locale}
        confirm={action.confirm ? pickText(action.confirm, locale, t) : undefined}
        confirmLabel={action.confirmLabel ? pickText(action.confirmLabel, locale, t) : undefined}
        disabled={typeof action.disabled === 'function' ? action.disabled(data) : Boolean(action.disabled)}
        busy={busyAction === action.name}
        onRun={() => runAction(action)}
      />
    );
  };

  const renderModalTriggerButton = (action: DeclarativeActionSpec<TData>) => {
    const label = pickText(action.label, locale, t);
    const disabled = (typeof action.disabled === 'function' ? action.disabled(data) : Boolean(action.disabled))
      || busyAction === action.name;
    return (
      <Button
        key={action.name}
        type="button"
        variant={buttonVariantFor(action.variant, 'outline')}
        size="sm"
        disabled={disabled}
        data-modal-trigger={action.name}
        onClick={() => openActionModal(action)}
      >
        {action.icon}
        {label}
      </Button>
    );
  };

  const selectMenuAction = (action: DeclarativeActionSpec<TData>) => {
    if (isModalAction(action)) {
      openActionModal(action);
      return;
    }
    const message = resolveConfirmMessage({
      variant: action.variant,
      confirm: action.confirm ? pickText(action.confirm, locale, t) : undefined,
      label: pickText(action.label, locale, t),
    }, locale);
    if (message) setPendingConfirm(action);
    else void runAction(action);
  };

  const renderHeaderMenu = (items: readonly DeclarativeActionSpec<TData>[]) => {
    const normal = items.filter((a) => !isDangerVariant(a.variant));
    const danger = items.filter((a) => isDangerVariant(a.variant));
    const item = (action: DeclarativeActionSpec<TData>) => (
      <DropdownMenuItem
        key={action.name}
        data-menu-action={action.name}
        {...(isDangerVariant(action.variant) ? { variant: 'danger' as const } : {})}
        disabled={(typeof action.disabled === 'function' ? action.disabled(data) : Boolean(action.disabled)) || busyAction === action.name}
        onSelect={() => selectMenuAction(action)}
      >
        {action.icon}
        {pickText(action.label, locale, t)}
      </DropdownMenuItem>
    );
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" data-header-more="" aria-label={t('更多操作')}>
            {t('更多')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {normal.map(item)}
          {normal.length > 0 && danger.length > 0 ? <DropdownMenuSeparator /> : null}
          {danger.map(item)}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const chromeActions = badges.length > 0 || modalActions.length > 0 || headerActions.length > 0 ? (
    <ContentStack direction="row" gap="tight" align="center">
      {badges.map((b, idx) => {
        const tone = resolveBadgeTone(b.tone, data, locale, t);
        const label = typeof b.label === 'function'
          ? (data !== undefined ? b.label(data, ctx) : '')
          : isDeclarativeValueExpr(b.label)
            ? evaluateDeclarativeExpr(b.label, data, locale, t)
            : pickText(b.label, locale, t);
        return <ToneBadge key={b.key ?? idx} tone={tone}>{label}</ToneBadge>;
      })}
      {headerButtons.map((action) => (isModalAction(action) ? renderModalTriggerButton(action) : renderActionButton(action, 'outline')))}
      {headerMenu.length > 0 ? renderHeaderMenu(headerMenu) : null}
    </ContentStack>
  ) : undefined;

  const renderField = (
    action: Pick<DeclarativeActionSpec<TData>, 'name' | 'confirm' | 'variant'>,
    field: DeclarativeActionFieldSpec,
    multiField: boolean,
    disabled: boolean,
    /** A row edit form keeps its own values; page actions keep theirs in `actionInputs`. */
    bind?: { readonly value: string; readonly setValue: (next: string) => void; readonly submit: () => void },
  ) => {
    const value = bind ? bind.value : actionInputs[action.name]?.[field.key] ?? field.defaultValue ?? '';
    const setValue = bind?.setValue ?? ((next: string) =>
      setActionInputs((prev) => ({ ...prev, [action.name]: { ...(prev[action.name] ?? {}), [field.key]: next } })));
    const label = pickText(field.label, locale, t);
    const hint = field.hint ? pickText(field.hint, locale, t) : undefined;
    const full = !multiField || field.type === 'textarea' || field.type === 'radio' || field.type === 'checkbox-group' || field.type === 'conversation';
    const options = (field.options ?? []).map((opt) => ({
      value: opt.value,
      label: pickText(opt.label, locale, t),
      description: opt.description ? pickText(opt.description, locale, t) : undefined,
      icon: opt.icon,
      badge: opt.badge,
      disabled: opt.disabled || disabled,
    }));
    const placeholder = field.placeholder ?? t('请输入{0}…', { 0: label });
    const id = `zhin-field-${bind ? 'row-' : ''}${action.name}-${field.key}`;
    if (field.type === 'switch') {
      return (
        <FormField key={field.key} label={label} full={full}>
          <SwitchRow checked={value === 'true'} onCheckedChange={(checked) => setValue(String(checked))} label={label} description={hint} disabled={disabled} />
        </FormField>
      );
    }
    let control: React.ReactNode;
    if (field.type === 'conversation') {
      control = (
        <ConversationPicker value={value} onChange={setValue} disabled={disabled} {...(field.conversationKinds ? { kinds: field.conversationKinds } : {})} />
      );
    } else if (field.type === 'radio' && field.options) {
      control = <RadioChoices aria-label={label} value={value} onValueChange={setValue} direction={field.direction} options={options} />;
    } else if (field.type === 'checkbox-group' && field.options) {
      control = (
        <CheckboxChoices value={value ? value.split(',').filter(Boolean) : []} onValueChange={(next) => setValue(next.join(','))} direction={field.direction} options={options} />
      );
    } else if (field.type === 'segmented' && field.options) {
      control = <SegmentedChoices aria-label={label} value={value || (field.options[0]?.value ?? '')} onValueChange={setValue} options={options} />;
    } else if (field.type === 'select' && field.options) {
      control = <ChoiceSelect id={id} aria-label={label} value={value} placeholder={field.placeholder ?? t('请选择…')} onValueChange={setValue} options={options} disabled={disabled} />;
    } else if (field.type === 'textarea') {
      control = <Textarea id={id} rows={field.rows ?? 3} placeholder={placeholder} value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)} />;
    } else {
      control = (
        <Input
          id={id}
          type={field.secret || field.type === 'password'
            ? 'password'
            : field.type === 'number' || field.type === 'date' || field.type === 'time' ? field.type : 'text'}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !disabled && !action.confirm && !isDangerVariant(action.variant)) {
              e.preventDefault();
              if (bind) bind.submit();
              else void runAction(action as DeclarativeActionSpec<TData>);
            }
          }}
        />
      );
    }
    return (
      <FormField key={field.key} label={label} hint={hint} required={field.required} full={full} htmlFor={id}>
        {control}
      </FormField>
    );
  };

  const renderSection = (section: DeclarativeSectionSpec<TData, Record<string, unknown>>, idx: number, sectionData: TData) => {
    const secKey = section.id ?? `sec-${idx}`;
    const rows: readonly Record<string, unknown>[] | undefined = section.items
      ? (typeof section.items === 'function'
        ? section.items(sectionData)
        : (() => {
            const resolved = resolveDataPath(sectionData, section.items);
            return Array.isArray(resolved) ? (resolved as readonly Record<string, unknown>[]) : [];
          })())
      : undefined;

    const entries = section.entries
      ? (typeof section.entries === 'function'
        ? section.entries(sectionData, ctx)
        : section.entries.map((entry) => {
            const inferredKey = entry.dataKey ?? (isDeclarativeValueExpr(entry.value) && typeof (entry.value as { $path?: unknown }).$path === 'string'
              ? (entry.value as { $path: string }).$path
              : undefined);
            const badgeLabel = entry.badge
              ? (isDeclarativeValueExpr(entry.badge.label)
                ? evaluateDeclarativeExpr(entry.badge.label, sectionData, locale, t)
                : pickText(entry.badge.label as DeclarativeI18nText, locale, t))
              : undefined;
            return {
              key: inferredKey,
              muted: isEntryMuted(entry.muted, sectionData, locale, t),
              badge: badgeLabel && badgeLabel !== '-' ? { label: badgeLabel, tone: resolveBadgeTone(entry.badge?.tone, sectionData, locale, t) } : undefined,
              hint: entry.hint ? pickText(entry.hint, locale, t) : undefined,
              label: typeof entry.label === 'string' || (entry.label && typeof entry.label === 'object' && ('zh' in entry.label || 'en' in entry.label || 'zh-CN' in entry.label))
                ? pickText(entry.label as DeclarativeI18nText, locale, t)
                : entry.label,
              value: isDeclarativeValueExpr(entry.value)
                ? evaluateDeclarativeExpr(entry.value, sectionData, locale, t)
                : entry.dataKey ? resolveDataPath(sectionData, entry.dataKey) : (entry.value as React.ReactNode),
            };
          }))
      : undefined;
    type EntryRow = { key?: string; label: React.ReactNode; value: unknown; hint?: React.ReactNode; muted?: boolean; badge?: { label: React.ReactNode; tone: BadgeTone } };
    const entryList: readonly EntryRow[] | undefined = entries
      ? (Array.isArray(entries)
        ? (entries as readonly EntryRow[])
        : Object.entries(entries as Readonly<Record<string, React.ReactNode>>).map(([label, value]) => ({ key: label, label, value })))
      : undefined;

    const renderEntries = (list: readonly EntryRow[]) => (
      <div className={GLASS_PANEL_CLASS}>
        <KeyValueList
          columns={section.columnsCount ?? 2}
          items={list.map((entry, entryIdx) => {
            const fieldKey = entry.key ?? (typeof entry.label === 'string' ? entry.label : undefined);
            const copyId = `${secKey}-entry-${entryIdx}`;
            const raw = entry.value;
            const copyText = typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' ? String(raw).trim() : '';
            const alreadyCopyable = (typeof raw === 'string' && /^https?:\/\/\S+$/iu.test(raw.trim())) || Boolean(fieldKey && CODE_KEY_PATTERN.test(fieldKey));
            const quickCopy = Boolean(copyText && copyText !== '-' && copyText !== '—' && !alreadyCopyable && typeof raw !== 'boolean');
            return {
              key: copyId,
              label: entry.label,
              hint: entry.hint,
              muted: entry.muted,
              value: (
                <>
                  {renderSmartValue(raw, fieldKey, copyId, copy, t)}
                  {entry.badge ? <ToneBadge tone={entry.badge.tone}>{entry.badge.label}</ToneBadge> : null}
                  {quickCopy ? <CopyValueButton copyKey={copyId} text={copyText} copy={copy} t={t} /> : null}
                </>
              ),
            };
          })}
        />
      </div>
    );

    const renderRows = (list: readonly Record<string, unknown>[]) => {
      if (list.length === 0) {
        // An inline-form action would run without its form; only dialog and form-less actions are offered.
        const emptyAction = section.emptyAction
          ? spec.actions?.find((a) => a.name === section.emptyAction && (isModalAction(a) || !a.fields || a.fields.length === 0))
          : undefined;
        return (
          <EmptyBlock
            title={section.emptyText ? pickText(section.emptyText, locale, t) : t('暂无数据')}
            description={section.emptyDescription ? pickText(section.emptyDescription, locale, t) : undefined}
            action={emptyAction ? (
              <div data-empty-action={emptyAction.name}>
                {isModalAction(emptyAction) ? renderModalTriggerButton(emptyAction) : renderActionButton(emptyAction, 'soft')}
              </div>
            ) : undefined}
          />
        );
      }
      if (section.layout === 'timeline') {
        return (
          <div className={GLASS_PANEL_CLASS}>
            <Timeline
              items={list.map((row, rowIdx) => ({
                id: String(row.id ?? row.key ?? rowIdx),
                title: String(row.title ?? row.name ?? row.label ?? row.id ?? `#${rowIdx + 1}`),
                description: row.description !== undefined ? String(row.description) : (row.summary !== undefined ? String(row.summary) : undefined),
                time: row.time !== undefined ? String(row.time) : (row.createdAt !== undefined ? String(row.createdAt) : undefined),
                tone: contentTone((typeof row.tone === 'string' ? row.tone : classifySemanticStatus(String(row.status ?? ''))) as BadgeTone | undefined),
                badge: row.status !== undefined ? renderSmartValue(row.status, 'status', `${secKey}-tl-${rowIdx}`, copy, t) : undefined,
              }))}
            />
          </div>
        );
      }
      if (section.columns && section.columns.length > 0 && section.layout !== 'cards') {
        const firstColumn = section.columns[0]?.key;
        const keyOf = (row: Record<string, unknown>, index: number) => rowKeyOf(row, index, section.rowKey, firstColumn);
        const columns: DataTableColumn<Record<string, unknown>>[] = section.columns.map((col) => {
          const colRender = col.render;
          return {
            ...col,
            render: colRender ? (value: unknown, row: Record<string, unknown>) => colRender(value, row, ctx) : undefined,
          };
        });
        return (
          <div className={GLASS_TABLE_CONTAINER_CLASS}>
            <DataTable
              columns={columns}
              rows={list}
              rowKey={section.rowKey}
              dictionary={spec.dictionary}
              emptyTitle={section.emptyText}
              {...(section.selectable || (section.batchActions && section.batchActions.length > 0) ? {
                selectable: true,
                selectedKeys: sectionSelections[secKey] ?? [],
                onSelectionChange: (keys: string[]) => setSectionSelections((prev) => ({ ...prev, [secKey]: keys })),
              } : {})}
              batchActions={section.batchActions?.map((ba) => ({
                key: ba.name,
                label: ba.label,
                icon: ba.icon,
                variant: ba.variant,
                confirm: ba.confirm,
                confirmLabel: ba.confirmLabel,
                busy: busyAction === `batch:${secKey}:${ba.name}`,
                onExecute: (selectedRows, selectedKeys) => runBatchAction(secKey, ba, selectedRows, selectedKeys),
              }))}
              rowActions={section.rowActions?.map((ra) => ({
                key: ra.name,
                label: ra.label,
                icon: ra.icon,
                variant: ra.variant,
                confirm: ra.confirm,
                confirmLabel: ra.confirmLabel,
                // An edit form confirms nothing up front (not even a danger one): the dialog is the confirmation.
                ...(ra.fields && ra.fields.length > 0 ? { confirm: undefined, noConfirm: true } : {}),
                disabled: typeof ra.disabled === 'function' ? ((row) => (ra.disabled as (row: Record<string, unknown>) => boolean)(row)) : ra.disabled,
                ...(ra.hidden ? { hidden: ra.hidden } : {}),
                busy: (row, index) => busyAction === `row:${secKey}:${ra.name}:${keyOf(row, index)}`,
                onExecute: (row, index) => (ra.fields && ra.fields.length > 0
                  ? openRowForm(secKey, ra, row, keyOf(row, index))
                  : runRowAction(secKey, ra, row, keyOf(row, index))),
              }))}
              renderExpandedRow={(() => {
                const renderExpanded = section.renderExpandedRow;
                return renderExpanded ? (row: Record<string, unknown>, index: number) => renderExpanded(row, index, ctx) : undefined;
              })()}
            />
          </div>
        );
      }
      if (section.renderItem) {
        return (
          <ContentStack gap="tight">
            {list.map((row, rowIdx) => (
              <Card key={String(row.id ?? row.key ?? row.ownerKey ?? rowIdx)} className={GLASS_CARD_CLASS}>
                <CardContent>{section.renderItem?.(row, rowIdx, ctx)}</CardContent>
              </Card>
            ))}
          </ContentStack>
        );
      }
      // Automatic cards: IDs and nested objects stay behind 「技术详情」 (D18 第 6 条).
      return (
        <Grid>
          {list.map((row, rowIdx) => {
            const { shown, technical } = splitTechnicalFields(row);
            return (
              <div key={String(row.id ?? row.key ?? row.ownerKey ?? rowIdx)} className={GLASS_RECORD_WRAPPER_CLASS}>
                <RecordCard
                  fields={shown.map(([k, v]) => ({ key: k, label: k, value: renderSmartValue(v, k, `${secKey}-card-${rowIdx}-${k}`, copy, t) }))}
                >
                  {technical.length > 0 ? (
                    <Disclosure summary={t('技术详情')}>
                      <KeyValueList columns={1} items={technical.map(([k, v]) => ({ key: k, label: k, value: renderSmartValue(v, k, `${secKey}-tech-${rowIdx}-${k}`, copy, t) }))} />
                    </Disclosure>
                  ) : null}
                </RecordCard>
              </div>
            );
          })}
        </Grid>
      );
    };

    const total = section.totalKey ? Number(resolveDataPath(sectionData, section.totalKey)) : NaN;
    const truncatedHint = rows && Number.isFinite(total) && total > rows.length ? (
      <p className="console-form-field-hint" data-truncated-hint="">{t('仅显示前 {0} 条，共 {1} 条', { 0: rows.length, 1: total })}</p>
    ) : null;
    const body = (
      <>
        {section.render ? section.render(sectionData, ctx) : null}
        {section.layout === 'json' ? <JsonValue value={rows ?? entryList ?? sectionData} t={t} /> : null}
        {entryList && section.layout !== 'json' ? renderEntries(entryList) : null}
        {rows && section.layout !== 'json' ? renderRows(rows) : null}
        {truncatedHint}
      </>
    );
    const title = section.title ? pickText(section.title, locale, t) : undefined;
    const sectionDescription = section.description ? pickText(section.description, locale, t) : undefined;
    if (section.collapsible) {
      return (
        <Disclosure
          key={secKey}
          className={GLASS_CARD_CLASS}
          summary={title ?? secKey}
          description={sectionDescription}
          defaultOpen={!section.defaultCollapsed}
          badge={rows ? <ToneBadge tone="neutral">{t('共 {0} 条', { 0: rows.length })}</ToneBadge> : undefined}
        >
          {body}
        </Disclosure>
      );
    }
    return (
      <Section key={secKey} id={section.id} title={title} description={sectionDescription}>
        {body}
      </Section>
    );
  };

  const renderStats = (statData: TData) => (
    <div className={GLASS_STAT_WRAPPER_CLASS}>
      <StatGrid label={t('统计')} data-stats="">
      {stats.map((stat, idx) => {
        const val = typeof stat.value === 'function' ? stat.value(statData, ctx) : evaluateDeclarativeExpr(stat.value, statData, locale, t);
        const hint = typeof stat.hint === 'function'
          ? stat.hint(statData)
          : isDeclarativeValueExpr(stat.hint) ? evaluateDeclarativeExpr(stat.hint, statData, locale, t) : (stat.hint ? pickText(stat.hint, locale, t) : undefined);
        const badgeLabel = stat.badge
          ? (typeof stat.badge.label === 'function'
            ? stat.badge.label(statData)
            : isDeclarativeValueExpr(stat.badge.label) ? evaluateDeclarativeExpr(stat.badge.label, statData, locale, t) : pickText(stat.badge.label, locale, t))
          : undefined;
        const rawProgress = typeof stat.progress === 'number'
          ? stat.progress
          : typeof stat.progress === 'string'
            ? Number(resolveDataPath(statData, stat.progress))
            : isDeclarativeValueExpr(stat.progress) ? Number(evaluateDeclarativeExpr(stat.progress, statData, locale, t)) : undefined;
        const sparkline = stat.sparkline ? resolveDataPath(statData, stat.sparkline) : undefined;
        const trendText = stat.trend
          ? (isDeclarativeValueExpr(stat.trend.value) ? evaluateDeclarativeExpr(stat.trend.value, statData, locale, t) : pickText(stat.trend.value, locale, t))
          : undefined;
        const trendTone: BadgeTone = stat.trend?.direction === 'down' ? 'warning' : 'neutral';
        const trendArrow = stat.trend?.direction === 'up' ? '↑ ' : stat.trend?.direction === 'down' ? '↓ ' : '';
        const tone = contentTone(stat.tone);
        return (
          <StatCard
            key={stat.key ?? idx}
            label={pickText(stat.label, locale, t)}
            icon={stat.image ?? stat.icon}
            value={val}
            unit={stat.unit ? pickText(stat.unit, locale, t) : undefined}
            tone={tone === 'danger' || tone === 'warning' ? tone : undefined}
            badge={stat.badge ? <ToneBadge tone={resolveBadgeTone(stat.badge.tone, statData, locale, t)}>{badgeLabel}</ToneBadge> : undefined}
            aside={trendText || (Array.isArray(sparkline) && sparkline.length >= 2) ? (
              <>
                {trendText ? <ToneBadge tone={trendTone}>{trendArrow}{trendText}</ToneBadge> : null}
                {Array.isArray(sparkline) && sparkline.length >= 2 ? <Sparkline values={sparkline.map(Number).filter(Number.isFinite)} tone={tone} /> : null}
              </>
            ) : undefined}
            footer={rawProgress !== undefined && Number.isFinite(rawProgress) ? <ProgressMeter value={rawProgress} tone={tone} /> : undefined}
            sub={hint}
          />
        );
      })}
      </StatGrid>
    </div>
  );

  const renderSections = (sectionData: TData) => {
    const allSections = spec.sections ?? [];
    const tabLabels = Array.from(new Set(allSections.map((s) => (s.tab ? pickText(s.tab, locale, t) : '')).filter(Boolean)));
    const currentTab = activeTab && tabLabels.includes(activeTab) ? activeTab : (tabLabels[0] ?? '');
    const visible = tabLabels.length > 1 ? allSections.filter((s) => !s.tab || pickText(s.tab, locale, t) === currentTab) : allSections;
    return (
      <>
        {tabLabels.length > 1 ? (
          <Tabs value={currentTab} onValueChange={setActiveTab}>
            <TabsList className="console-glass-pill inline-flex rounded-full p-1 gap-1">
              {tabLabels.map((label) => (
                <TabsTrigger key={label} value={label} className="rounded-full px-3.5 py-1.5 text-xs font-medium transition-all">
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
        {visible.map((section, idx) => renderSection(section, allSections.indexOf(section) >= 0 ? allSections.indexOf(section) : idx, sectionData))}
      </>
    );
  };

  const ready = data !== undefined && resource.state !== 'empty';
  const refreshSpec: RefreshControlProps = {
    onRefresh: resource.refresh,
    updatedAt: resource.lastSuccessAt ?? null,
    intervalMs: pollIntervalMs,
    onIntervalChange: setPollIntervalMs,
    refreshing: resource.refreshing,
  };
  const chromeDeps = [data, busyAction, openModalAction, locale, spec, pluginId];
  const modalDialog = activeModalAction ? (() => {
    const isBusy = busyAction === activeModalAction.name;
    const isDisabled = typeof activeModalAction.disabled === 'function'
      ? activeModalAction.disabled(data)
      : Boolean(activeModalAction.disabled);
    const fields = activeModalAction.fields ?? [];
    const hasConversation = fields.some((f) => f.type === 'conversation');
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) closeActionModal();
        }}
      >
        <DialogContent
          data-action-dialog={activeModalAction.name}
          style={actionDialogStyle(hasConversation)}
        >
          <DialogHeader>
            <DialogTitle>{pickText(activeModalAction.label, locale, t)}</DialogTitle>
            {activeModalAction.description ? (
              <DialogDescription>{pickText(activeModalAction.description, locale, t)}</DialogDescription>
            ) : null}
          </DialogHeader>
          {modalError ? (
            <NoticeBlock tone="danger" onDismiss={() => setModalError(undefined)} dismissLabel={t('关闭')}>
              {modalError}
            </NoticeBlock>
          ) : null}
          <ContentStack>
            {fields.map((field) => renderField(activeModalAction, field, false, isDisabled || isBusy))}
            {renderActionResultPreview(activeModalAction.name, actionResults[activeModalAction.name])}
            {activeModalAction.result && activeModalAction.name in inlineResults ? (
              <ActionInlineResult
                name={activeModalAction.name}
                spec={activeModalAction.result}
                result={inlineResults[activeModalAction.name]?.result ?? {}}
                fallbackTone={inlineResults[activeModalAction.name]?.tone}
                message={inlineResults[activeModalAction.name]?.message}
                locale={locale}
                t={t}
                onDismiss={() => setInlineResults((prev) => {
                  const next = { ...prev };
                  delete next[activeModalAction.name];
                  return next;
                })}
              />
            ) : null}
          </ContentStack>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={closeActionModal}>
              {t('取消')}
            </Button>
            <ActionButton
              label={pickText(activeModalAction.label, locale, t)}
              icon={activeModalAction.icon}
              variant={isDangerVariant(activeModalAction.variant) ? activeModalAction.variant : undefined}
              fallbackVariant="primary"
              locale={locale}
              confirm={activeModalAction.confirm ? pickText(activeModalAction.confirm, locale, t) : undefined}
              confirmLabel={activeModalAction.confirmLabel ? pickText(activeModalAction.confirmLabel, locale, t) : undefined}
              disabled={isDisabled}
              busy={isBusy}
              onRun={() => runAction(activeModalAction)}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  })() : null;

  const rowFormDialog = rowForm ? (() => {
    const { action } = rowForm;
    const isBusy = busyAction === `row:${rowForm.secKey}:${action.name}:${rowForm.rowKey}`;
    const fields = action.fields ?? [];
    const hasConversation = fields.some((f) => f.type === 'conversation');
    const label = pickText(action.label, locale, t);
    return (
      <Dialog open onOpenChange={(open) => { if (!open && !isBusy) setRowForm(undefined); }}>
        <DialogContent
          data-row-action-dialog={action.name}
          style={actionDialogStyle(hasConversation)}
        >
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            {action.description ? <DialogDescription>{pickText(action.description, locale, t)}</DialogDescription> : null}
          </DialogHeader>
          {rowForm.error ? (
            <NoticeBlock tone="danger" onDismiss={() => setRowForm((prev) => (prev ? { ...prev, error: undefined } : prev))} dismissLabel={t('关闭')}>
              {rowForm.error}
            </NoticeBlock>
          ) : null}
          <ContentStack>
            {fields.map((field) => renderField(action, field, false, isBusy, {
              value: rowForm.values[field.key] ?? '',
              setValue: (next) => setRowForm((prev) => (prev ? { ...prev, values: { ...prev.values, [field.key]: next } } : prev)),
              submit: () => { void submitRowForm(); },
            }))}
          </ContentStack>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" disabled={isBusy} onClick={() => setRowForm(undefined)}>
              {t('取消')}
            </Button>
            <ActionButton
              label={action.submitLabel ? pickText(action.submitLabel, locale, t) : t('保存')}
              variant={isDangerVariant(action.variant) ? action.variant : undefined}
              fallbackVariant="primary"
              locale={locale}
              confirm={action.confirm ? pickText(action.confirm, locale, t) : undefined}
              confirmLabel={action.confirmLabel ? pickText(action.confirmLabel, locale, t) : undefined}
              busy={isBusy}
              onRun={submitRowForm}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  })() : null;

  const menuConfirmDialog = pendingConfirm ? (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) setPendingConfirm(undefined); }}
      title={resolveConfirmMessage({
        variant: pendingConfirm.variant,
        confirm: pendingConfirm.confirm ? pickText(pendingConfirm.confirm, locale, t) : undefined,
        label: pickText(pendingConfirm.label, locale, t),
      }, locale) ?? ''}
      variant={isDangerVariant(pendingConfirm.variant) ? 'destructive' : 'default'}
      confirmLabel={pendingConfirm.confirmLabel ? pickText(pendingConfirm.confirmLabel, locale, t) : pickText(pendingConfirm.label, locale, t)}
      onConfirm={async () => { await runAction(pendingConfirm); }}
    />
  ) : null;

  const pageContent = (
    <>
      {notice ? <NoticeBlock tone={notice.tone} onDismiss={() => setNotice(undefined)} dismissLabel={t('关闭')}>{notice.message}</NoticeBlock> : null}
      {headerActions.map((a) => (actionResults[a.name] ? <React.Fragment key={`header-res-${a.name}`}>{renderActionResultPreview(a.name, actionResults[a.name])}</React.Fragment> : null))}

      {resource.state === 'loading' ? <LoadingBlock label={t('加载中…')} /> : null}
      {resource.state === 'error' ? (
        <ErrorBlock message={`${t('加载失败')}：${formatError(resource.error, t)}`} details={resource.error?.message} onRetry={() => { void resource.refresh(); }} />
      ) : null}
      {resource.state === 'stale' ? (
        <NoticeBlock tone="warning">
          {resource.lastSuccessAt !== undefined ? t('数据可能已过期，上次成功 {0}', { 0: new Date(resource.lastSuccessAt).toLocaleTimeString() }) : t('数据可能已过期')}
          {resource.error?.message ? ` ${t('最近一次刷新失败：{0}', { 0: resource.error.message })}` : ''}
        </NoticeBlock>
      ) : null}
      {resource.state === 'empty' ? (
        <EmptyBlock
          title={spec.emptyTitle ? pickText(spec.emptyTitle, locale, t) : t('暂无数据')}
          description={spec.emptyDescription ? pickText(spec.emptyDescription, locale, t) : undefined}
        />
      ) : null}

      {ready && stats.length > 0 ? renderStats(data) : null}

      {ready && formActions.length > 0 ? (
        <Section id="zhin-actions-section" title={t('操作')}>
          <Grid min="24rem">
            {formActions.map((action) => {
              const isBusy = busyAction === action.name;
              const isDisabled = typeof action.disabled === 'function' ? action.disabled(data) : Boolean(action.disabled);
              const fields = action.fields ?? [];
              return (
                <Card key={action.name} id={`zhin-action-${action.name}`} className={GLASS_CARD_CLASS}>
                  <CardHeader>
                    <CardTitle>{pickText(action.label, locale, t)}</CardTitle>
                    {action.description ? <span className="console-form-field-hint">{pickText(action.description, locale, t)}</span> : null}
                  </CardHeader>
                  <CardContent>
                    <ContentStack>
                      <Grid min="14rem">
                        {fields.map((field) => renderField(action, field, fields.length >= 2, isDisabled || isBusy))}
                      </Grid>
                      <ContentStack direction="row" gap="tight">{renderActionButton(action, 'soft')}</ContentStack>
                      {renderActionResultPreview(action.name, actionResults[action.name])}
                      {action.result && action.name in inlineResults ? (
                        <ActionInlineResult
                          name={action.name}
                          spec={action.result}
                          result={inlineResults[action.name]?.result ?? {}}
                          fallbackTone={inlineResults[action.name]?.tone}
                          message={inlineResults[action.name]?.message}
                          locale={locale}
                          t={t}
                          onDismiss={() => setInlineResults((prev) => {
                            const next = { ...prev };
                            delete next[action.name];
                            return next;
                          })}
                        />
                      ) : null}
                    </ContentStack>
                  </CardContent>
                </Card>
              );
            })}
          </Grid>
        </Section>
      ) : null}

      {ready ? renderSections(data) : null}
      {ready && spec.render ? spec.render(data, ctx) : null}
      {spec.footnote ? <p className="console-form-field-hint">{pickText(spec.footnote, locale, t)}</p> : null}
      {modalDialog}
      {rowFormDialog}
      {menuConfirmDialog}
    </>
  );

  return {
    usesConversations,
    conversations,
    pluginId,
    resolvedTitle,
    description,
    chromeActions,
    refreshSpec,
    chromeDeps,
    pageContent,
  };
}

DeclarativePageView.capabilities = DECLARATIVE_PAGE_CAPABILITIES;

/**
 * 声明式插件 Console 页面工厂：非适配器插件只需 ~20 行配置即可构建带统计卡片、状态徽标、
 * 操作按钮（自动对接 `usePluginRpc` / `pluginRpc`）与数据列表/表格的完整 Console 页。
 */
export function createDeclarativePage<TData = Record<string, unknown>>(
  spec: DeclarativePageSpec<TData>,
): React.ComponentType<DeclarativePageComponentProps> {
  const bp = buildDeclarativeBlueprint(spec);
  const fn = function DeclarativePluginPage(props?: DeclarativePageComponentProps) {
    if (props === undefined && !(globalThis as Record<string, unknown>).__ZHIN_ALLOW_RAW_BLUEPRINT__) {
      return bp as unknown as React.ReactElement;
    }
    return DeclarativePageView({ spec, pageProps: props ?? {} });
  };
  return Object.assign(fn, bp);
}

if (typeof globalThis !== 'undefined') {
  (globalThis as Record<string, unknown>).__ZHIN_RENDER_BLUEPRINT__ = (
    bp: unknown,
    props?: DeclarativePageComponentProps,
  ) =>
    React.createElement(
      DeclarativePageView as React.ComponentType<{
        readonly spec: DeclarativePageSpec;
        readonly pageProps?: DeclarativePageComponentProps;
      }>,
      {
        spec: (((bp as { reviewSpec?: unknown })?.reviewSpec != null
          ? bp
          : ((bp as { spec?: DeclarativePageSpec })?.spec ?? bp)) as DeclarativePageSpec),
        pageProps: props,
      },
    );
}
