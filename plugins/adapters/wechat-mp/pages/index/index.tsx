import { definePage } from '@zhin.js/console-contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
  PageHeader,
  RefreshControl,
  Section,
  Skeleton,
  StatCard,
  StatGrid,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { AccountDialog } from './AccountDialog.js';
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  TrashIcon,
  WebhookIcon,
  WechatIcon,
} from './icons.js';
import {
  buildWebhookCallbackUrl,
  callPluginRpc,
  copyText,
  describeWechatMpError,
  generateEncodingAESKey,
  generateVerificationToken,
  resolveWechatMpPluginId,
} from './rpc.js';
import { wechatMpWorkbenchStyles } from './styles.js';
import type {
  AccountEditorState,
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  AdapterRuntimeEndpointView,
  AdapterTestResult,
  WechatMpWorkbenchDefaults,
  WechatMpWorkbenchResponse,
} from './types.js';

export const meta = definePage({
  title: '微信公众号',
  titleI18n: { en: 'WeChat MP' },
  icon: 'MessageSquare',
  order: 75,
  requiredPermissions: ['wechat-mp:read'],
  keywords: {
    'zh-CN': ['公众号', '微信', '订阅号', '服务号', 'Webhook', 'EncodingAESKey'],
    en: ['wechat', 'official account', 'webhook', 'aes'],
  },
  fullWidth: true,
});

export interface WechatMpWorkbenchPageProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<WechatMpWorkbenchResponse> | null;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
}

type ConfirmAction =
  | { readonly kind: 'remove'; readonly id: string; readonly instanceId: string }
  | { readonly kind: 'migration'; readonly ids: readonly string[] };

const PAGE_DICT: Readonly<Record<string, string>> = {
  '微信公众号接入与回调工作台': 'WeChat MP Workbench',
  '管理公众号凭证、Webhook 回调签名与 AES 加解密、被动/客服回复模式及运行时实例。':
    'Manage Official Account credentials, webhook URL & AES encryption, reply mode, and live endpoints.',
  '接入公众号': 'Add Account',
  '账号列表': 'Accounts',
  '配置指引与密钥生成': 'Setup & Key Generator',
  '账号总览': 'Account Fleet',
  '已接公众号': 'Accounts',
  '运行中': 'Active',
  '默认回调路径': 'Webhook Path',
  '启动异常': 'Failures',
  '尚未接入公众号账号': 'No Official Account connected',
  '在微信公众平台「开发 → 基本配置」准备好 AppID、AppSecret 与服务器校验参数后，点击下方按钮接入首个账号。':
    'Prepare AppID, AppSecret, Token, and EncodingAESKey from WeChat MP settings, then add your first endpoint.',
  '查看配置指引': 'View Guide',
  '微信公众平台「开发 → 基本配置」三步接入指引': 'WeChat MP Basic Config 3-Step Guide',
  '1. 获取开发者凭证': '1. Developer Credentials',
  '前往微信公众平台「开发 → 基本配置」，复制 AppID 与 AppSecret，并将本机公网出口 IP 加入公众号 IP 白名单。':
    'Open WeChat MP -> Development -> Basic Config, copy AppID/AppSecret, and whitelist this server IP.',
  '2. 填写服务器地址 (URL)': '2. Server URL & Token',
  '将下方 Webhook URL、随机 Token 与 43 位 EncodingAESKey 填入「服务器配置」，再在本工作台创建账号。':
    'Paste the webhook URL, generated Token, and 43-char EncodingAESKey into WeChat MP Server Config.',
  '3. 对齐消息加解密方式': '3. Encryption Alignment',
  '明文 / 兼容 / 安全模式须与公众号后台完全一致；被动回复超时建议保持 4500ms（微信官方 5 秒硬限）。':
    'Keep plain / compatible / secure mode identical on both sides; keep passive timeout <= 4500ms.',
  '服务器地址 URL 预览': 'Webhook Callback URL Preview',
  '一键生成 Token（32 位）': 'Generate 32-char Token',
  '一键生成 EncodingAESKey（43 位）': 'Generate 43-char Key',
  '复制': 'Copy',
  '已复制': 'Copied',
  '已启动': 'Running',
  '已停止': 'Stopped',
  '启动中': 'Starting',
  '明文模式': 'Plain',
  '兼容模式': 'Compatible',
  '安全模式': 'Secure',
  '被动回复': 'Passive',
  '客服消息': 'CustomerSvc',
  'Token 有效': 'Token Valid',
  'Token 待刷新': 'Token Pending',
  'AES 已配': 'AES Set',
  '启动': 'Start',
  '停止': 'Stop',
  '测试': 'Test',
  '编辑': 'Edit',
  '删除': 'Remove',
  '对话': 'Chat',
  '从配置导入': 'Import from Config',
  '写回配置': 'Write Back Config',
  '检测到配置文件与运行库存在漂移': 'Config file drift detected',
  '确认删除账号': 'Confirm Account Removal',
  '确定移除账号 {0} 吗？移除后该公众号将停止接收 Webhook 消息。':
    'Remove endpoint {0}? The Official Account will stop receiving webhook callbacks.',
  '确认迁移账号目录': 'Confirm Account Store Migration',
  '检测到旧配置尚未纳入存储目录，确认将其导入托管存储并继续吗？':
    'Legacy config endpoints are not yet imported into managed storage. Confirm migration?',
  '加载微信公众号状态': 'Load WeChat MP workbench',
  '更新公众号配置': 'Update WeChat MP account',
  '创建公众号账号': 'Create WeChat MP account',
  '替换公众号账号': 'Replace WeChat MP account',
  '测试公众号连通性': 'Test WeChat MP connectivity',
  '已启动 {0}': 'Started {0}',
  '已停止 {0}': 'Stopped {0}',
  '已移除 {0}': 'Removed {0}',
  '连通性正常（{0}）': 'Connectivity OK ({0})',
  '连通性异常（{0}）：{1}': 'Connectivity failed ({0}): {1}',
  '已保存账号 {0}': 'Saved account {0}',
  '已从配置文件导入 {0} 个账号': 'Imported {0} account(s) from config',
  '已将存储账号写回配置文件': 'Wrote managed endpoints back to config',
};

const EMPTY_DEFAULTS: WechatMpWorkbenchDefaults = {
  path: '/wechat/webhook',
  encrypt: false,
  encryptMode: 'plain',
  replyMode: 'passive',
  passiveReplyTimeoutMs: 4500,
};

export default function WechatMpWorkbenchPage({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialDrift,
}: WechatMpWorkbenchPageProps) {
  const { locale, t } = useLocale(PAGE_DICT);

  const [pluginId, setPluginId] = useState('wechat-mp');
  const [pluginIdReady, setPluginIdReady] = useState(false);

  const hasInitial =
    initialStatus !== undefined || initialWorkbench !== undefined || initialDrift !== undefined;

  const [status, setStatus] = useState<AdapterConsoleStatusResponse>(
    () => (initialStatus as AdapterConsoleStatusResponse) ?? {},
  );
  const [workbench, setWorkbench] = useState<WechatMpWorkbenchResponse>(
    () => (initialWorkbench as WechatMpWorkbenchResponse) ?? {},
  );
  const [drift, setDrift] = useState<AdapterDriftReport>(
    () => (initialDrift as AdapterDriftReport) ?? {},
  );
  const [loading, setLoading] = useState(!hasInitial);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [pollInterval, setPollInterval] = useState(0);

  const [activeTab, setActiveTab] = useState('accounts');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, AdapterTestResult>>({});

  const [generatedToken, setGeneratedToken] = useState('');
  const [generatedAesKey, setGeneratedAesKey] = useState('');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editor, setEditor] = useState<AccountEditorState | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const latestStatusRef = useRef<AdapterConsoleStatusResponse>(status);
  latestStatusRef.current = status;

  useEffect(() => {
    const controller = new AbortController();
    void resolveWechatMpPluginId(controller.signal).then((resolved) => {
      if (!controller.signal.aborted) {
        setPluginId(resolved);
        setPluginIdReady(true);
      }
    });
    return () => controller.abort();
  }, []);

  const loadAll = useCallback(
    async (explicit = false) => {
      if (!pluginIdReady) return;
      if (explicit || !latestStatusRef.current?.runtime) setRefreshing(true);
      try {
        const [statusRes, wbRes, driftRes] = await Promise.all([
          callPluginRpc<AdapterConsoleStatusResponse>(pluginId, 'status', {}),
          callPluginRpc<WechatMpWorkbenchResponse>(pluginId, 'workbench', {}),
          callPluginRpc<AdapterDriftReport>(pluginId, 'endpoint-drift', {}).catch(() => ({})),
        ]);
        setStatus(statusRes ?? {});
        setWorkbench(wbRes ?? {});
        setDrift(driftRes ?? {});
        setLoadError(null);
        setUpdatedAt(Date.now());
      } catch (err) {
        setLoadError(describeWechatMpError(err, locale, t('加载微信公众号状态')));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [pluginId, pluginIdReady, locale, t],
  );

  useEffect(() => {
    if (pluginIdReady) void loadAll(false);
  }, [pluginIdReady, loadAll]);

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefreshKey.current, refreshKey)) return;
    seenRefreshKey.current = refreshKey;
    void loadAll(true);
  }, [refreshKey, loadAll]);

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const defaults: WechatMpWorkbenchDefaults = useMemo(
    () => ({
      path: workbench?.defaults?.path || EMPTY_DEFAULTS.path,
      encrypt: workbench?.defaults?.encrypt ?? EMPTY_DEFAULTS.encrypt,
      encryptMode: workbench?.defaults?.encryptMode ?? EMPTY_DEFAULTS.encryptMode,
      replyMode: workbench?.defaults?.replyMode ?? EMPTY_DEFAULTS.replyMode,
      passiveReplyTimeoutMs:
        workbench?.defaults?.passiveReplyTimeoutMs ?? EMPTY_DEFAULTS.passiveReplyTimeoutMs,
    }),
    [workbench],
  );

  const runtime = status?.runtime;
  const runtimeEndpoints = useMemo(
    () => (Array.isArray(runtime?.endpoints) ? runtime.endpoints : []),
    [runtime],
  );
  const workbenchEndpoints = useMemo(
    () => (Array.isArray(workbench?.endpoints) ? workbench.endpoints : []),
    [workbench],
  );

  const mergedAccounts = useMemo(() => {
    const wbMap = new Map(workbenchEndpoints.map((item) => [item.id, item]));
    const rtMap = new Map(runtimeEndpoints.map((item) => [item.id, item]));
    const seenIds = new Set<string>();
    const ids: string[] = [];
    for (const item of workbenchEndpoints) {
      if (item?.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        ids.push(item.id);
      }
    }
    for (const item of runtimeEndpoints) {
      if (item?.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        ids.push(item.id);
      }
    }
    return ids.map((id) => {
      const wb = wbMap.get(id);
      const rt: AdapterRuntimeEndpointView | undefined = rtMap.get(id);
      const rtVals = rt?.values ?? {};
      const appId = wb?.appId ?? (rtVals.appId && rtVals.appId !== '••••••' ? rtVals.appId : null);
      const encryptMode = wb?.encryptMode ?? (
        rtVals.encryptMode === 'compatible' || rtVals.encryptMode === 'secure'
          ? rtVals.encryptMode
          : rtVals.encrypt === 'true'
            ? 'compatible'
            : defaults.encryptMode
      );
      const replyMode = wb?.replyMode ?? (
        rtVals.replyMode === 'customer_service' ? 'customer_service' : defaults.replyMode
      );
      const passiveReplyTimeoutMs = wb?.passiveReplyTimeoutMs ?? (
        Number(rtVals.passiveReplyTimeoutMs) || defaults.passiveReplyTimeoutMs
      );
      return {
        id,
        instanceId: wb?.instanceId ?? rt?.instanceId ?? id,
        desiredEnabled: wb?.desiredEnabled ?? rt?.desiredEnabled ?? false,
        started: wb?.started ?? rt?.started ?? false,
        open: wb?.open ?? rt?.open ?? false,
        stopped: wb?.stopped ?? rt?.stopped ?? true,
        startFailure: wb?.startFailure ?? rt?.startFailure ?? null,
        appId,
        path: wb?.path ?? (rtVals.path || defaults.path),
        encryptMode,
        replyMode,
        passiveReplyTimeoutMs,
        commandPrefix: wb?.commandPrefix ?? rtVals.commandPrefix ?? '',
        encodingAESKeyConfigured: wb?.encodingAESKeyConfigured ?? Boolean(rtVals.encodingAESKey),
        tokenActive: wb?.tokenActive ?? false,
        rawValues: rtVals,
      };
    });
  }, [workbenchEndpoints, runtimeEndpoints, defaults]);

  const activeCount = useMemo(
    () => mergedAccounts.filter((item) => item.started || item.open).length,
    [mergedAccounts],
  );
  const failedCount = useMemo(
    () => mergedAccounts.filter((item) => Boolean(item.startFailure)).length,
    [mergedAccounts],
  );

  const missingFromStore = useMemo(
    () => (Array.isArray(drift?.missingFromStore) ? drift.missingFromStore : []),
    [drift],
  );
  const missingFromConfig = useMemo(
    () => (Array.isArray(drift?.missingFromConfig) ? drift.missingFromConfig : []),
    [drift],
  );
  const modifiedDrift = useMemo(
    () => (Array.isArray(drift?.modified) ? drift.modified : []),
    [drift],
  );
  const hasDrift =
    Boolean(drift?.hasDrift) ||
    missingFromStore.length > 0 ||
    missingFromConfig.length > 0 ||
    modifiedDrift.length > 0;

  const openAddDialog = useCallback(() => {
    setEditor({
      mode: 'add',
      id: '',
      values: {
        path: defaults.path,
        encryptMode: defaults.encryptMode,
        encrypt: defaults.encrypt ? 'true' : 'false',
        replyMode: defaults.replyMode,
        passiveReplyTimeoutMs: String(defaults.passiveReplyTimeoutMs),
        commandPrefix: '',
      },
    });
    setDialogOpen(true);
  }, [defaults]);

  const openEditDialog = useCallback((account: (typeof mergedAccounts)[number]) => {
    setEditor({
      mode: 'edit',
      id: account.id,
      originalId: account.id,
      instanceId: account.instanceId,
      ...(account.appId ? { originalAppId: account.appId } : {}),
      values: {
        ...account.rawValues,
        ...(account.appId ? { appId: account.appId } : {}),
        path: account.path,
        encryptMode: account.encryptMode,
        encrypt: account.encryptMode === 'plain' ? 'false' : 'true',
        replyMode: account.replyMode,
        passiveReplyTimeoutMs: String(account.passiveReplyTimeoutMs),
        commandPrefix: account.commandPrefix,
      },
    });
    setDialogOpen(true);
  }, []);

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    }
  };

  const handleMutateAccount = async (params: {
    readonly mode: 'add' | 'edit';
    readonly replace: boolean;
    readonly startAfterAdd: boolean;
    readonly id: string;
    readonly instanceId?: string;
    readonly values: Record<string, string>;
  }) => {
    const current = latestStatusRef.current?.runtime;
    const expectedRevision = current?.revision ?? 0;
    const expectedGeneration = current?.generation ?? 0;
    const key = params.mode === 'add' ? 'add' : params.id;
    setBusyKey(key);
    try {
      let result: AdapterMutationResult;
      if (params.mode === 'add') {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-add', {
          id: params.id,
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
        if (params.startAfterAdd) {
          try {
            await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
              id: result.endpointId ?? params.id,
              ...(result.instanceId ? { instanceId: result.instanceId } : {}),
              expectedGeneration: result.runtime.generation,
              expectedRevision: result.runtime.revision,
            });
          } catch (startErr) {
            setNotice({
              kind: 'error',
              message: describeWechatMpError(startErr, locale, t('启动')),
            });
            await loadAll(false);
            return;
          }
        }
      } else if (params.replace && params.instanceId) {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-replace', {
          instanceId: params.instanceId,
          id: params.id,
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
      } else {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-update', {
          id: params.id,
          ...(params.instanceId ? { instanceId: params.instanceId } : {}),
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
      }
      setNotice({ kind: 'ok', message: t('已保存账号 {0}', result.endpointId ?? params.id) });
      await loadAll(false);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStart = async (id: string, instanceId: string, start: boolean) => {
    const current = latestStatusRef.current?.runtime;
    const method = start ? 'endpoint-start' : 'endpoint-stop';
    setBusyKey(`${method}:${id}`);
    try {
      await callPluginRpc<AdapterMutationResult>(pluginId, method, {
        id,
        instanceId,
        expectedGeneration: current?.generation ?? 0,
        expectedRevision: current?.revision ?? 0,
      });
      setNotice({ kind: 'ok', message: start ? t('已启动 {0}', id) : t('已停止 {0}', id) });
      await loadAll(false);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: describeWechatMpError(err, locale, start ? t('启动') : t('停止')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTest = async (id: string) => {
    setBusyKey(`test:${id}`);
    try {
      const res = await callPluginRpc<AdapterTestResult>(pluginId, 'endpoint-test', { id });
      setTestResults((prev) => ({ ...prev, [id]: res }));
      setNotice({
        kind: res.ok ? 'ok' : 'error',
        message: res.ok
          ? t('连通性正常（{0}）', id)
          : t('连通性异常（{0}）：{1}', id, res.message ?? 'Error'),
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: describeWechatMpError(err, locale, t('测试公众号连通性')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmAction) return;
    const current = latestStatusRef.current?.runtime;
    if (confirmAction.kind === 'remove') {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-remove', {
        id: confirmAction.id,
        instanceId: confirmAction.instanceId,
        expectedGeneration: current?.generation ?? 0,
        expectedRevision: current?.revision ?? 0,
      });
      setNotice({ kind: 'ok', message: t('已移除 {0}', confirmAction.id) });
      setConfirmAction(null);
      await loadAll(false);
      return;
    }
    let expectedGeneration = current?.generation ?? 0;
    let expectedRevision = current?.revision ?? 0;
    for (const [idx, importId] of confirmAction.ids.entries()) {
      const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-import', {
        id: importId,
        start: false,
        expectedGeneration,
        expectedRevision,
        ...(idx === 0 ? { confirmMigration: true } : {}),
      });
      expectedGeneration = res.runtime.generation;
      expectedRevision = res.runtime.revision;
    }
    setNotice({ kind: 'ok', message: t('已从配置文件导入 {0} 个账号', confirmAction.ids.length) });
    setConfirmAction(null);
    await loadAll(false);
  };

  const handleImportDrift = async () => {
    if (missingFromStore.length === 0) return;
    const current = latestStatusRef.current?.runtime;
    if (current?.needsMigration) {
      setConfirmAction({ kind: 'migration', ids: missingFromStore });
      return;
    }
    setBusyKey('drift-import');
    try {
      let expectedGeneration = current?.generation ?? 0;
      let expectedRevision = current?.revision ?? 0;
      for (const importId of missingFromStore) {
        const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-import', {
          id: importId,
          start: false,
          expectedGeneration,
          expectedRevision,
        });
        expectedGeneration = res.runtime.generation;
        expectedRevision = res.runtime.revision;
      }
      setNotice({ kind: 'ok', message: t('已从配置文件导入 {0} 个账号', missingFromStore.length) });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeWechatMpError(err, locale, t('从配置导入')) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleWritebackDrift = async () => {
    const current = latestStatusRef.current?.runtime;
    const ids = Array.from(new Set([...missingFromConfig, ...modifiedDrift]));
    if (ids.length === 0) return;
    setBusyKey('drift-writeback');
    try {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-writeback', {
        ids,
        expectedGeneration: current?.generation ?? 0,
      });
      setNotice({ kind: 'ok', message: t('已将存储账号写回配置文件') });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeWechatMpError(err, locale, t('写回配置')) });
    } finally {
      setBusyKey(null);
    }
  };

  const headerActions = useMemo(
    () => (
      <Button size="sm" onClick={openAddDialog}>
        <PlusIcon />
        {t('接入公众号')}
      </Button>
    ),
    [openAddDialog, t],
  );

  const refreshConfig = useMemo(
    () => ({
      onRefresh: () => void loadAll(true),
      loading: refreshing,
      lastUpdated: updatedAt,
      intervalSec: pollInterval,
      onIntervalChange: setPollInterval,
    }),
    [loadAll, refreshing, updatedAt, pollInterval],
  );

  const inShell = usePageChrome({
    title: t('微信公众号接入与回调工作台'),
    description: t('管理公众号凭证、Webhook 回调签名与 AES 加解密、被动/客服回复模式及运行时实例。'),
    actions: headerActions,
    refresh: refreshConfig,
  });

  const defaultWebhookUrl = useMemo(
    () => buildWebhookCallbackUrl(defaults.path),
    [defaults.path],
  );

  return (
    <div className="zhin-wxmp-wb">
      <style>{wechatMpWorkbenchStyles}</style>

      {!inShell && (
        <PageHeader
          title={t('微信公众号接入与回调工作台')}
          description={t('管理公众号凭证、Webhook 回调签名与 AES 加解密、被动/客服回复模式及运行时实例。')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <RefreshControl {...refreshConfig} />
              {headerActions}
            </div>
          }
        />
      )}

      <ContentStack gap="section">
        {loadError && (
          <ErrorAlert error={loadError} onRetry={() => void loadAll(true)} />
        )}

        {notice && (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        )}

        {hasDrift && (
          <Banner
            tone="warn"
            icon={<AlertTriangleIcon />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {missingFromStore.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyKey !== null}
                    onClick={() => void handleImportDrift()}
                  >
                    {t('从配置导入')} ({missingFromStore.length})
                  </Button>
                )}
                {(missingFromConfig.length > 0 || modifiedDrift.length > 0) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyKey !== null}
                    onClick={() => void handleWritebackDrift()}
                  >
                    {t('写回配置')}
                  </Button>
                )}
              </div>
            }
          >
            {t('检测到配置文件与运行库存在漂移')}
          </Banner>
        )}

        <StatGrid label={t('账号总览')}>
          <StatCard
            icon={<WechatIcon />}
            label={t('已接公众号')}
            value={mergedAccounts.length}
          />
          <StatCard
            icon={<ShieldCheckIcon />}
            label={t('运行中')}
            value={activeCount}
          />
          <StatCard
            icon={<WebhookIcon />}
            label={t('默认回调路径')}
            value={<CodeText>{defaults.path}</CodeText>}
          />
          <StatCard
            icon={<AlertTriangleIcon />}
            label={t('启动异常')}
            value={failedCount}
            tone={failedCount > 0 ? 'danger' : undefined}
          />
        </StatGrid>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="accounts">{t('账号列表')}</TabsTrigger>
            <TabsTrigger value="guide">{t('配置指引与密钥生成')}</TabsTrigger>
          </TabsList>

          <TabsContent value="accounts">
            <ContentStack gap="stack">
              {loading ? (
                <Grid min="18rem">
                  <Skeleton className="h-32 w-full" />
                  <Skeleton className="h-32 w-full" />
                </Grid>
              ) : mergedAccounts.length === 0 ? (
                <EmptyState
                  illustration="messages"
                  title={t('尚未接入公众号账号')}
                  description={t('在微信公众平台「开发 → 基本配置」准备好 AppID、AppSecret 与服务器校验参数后，点击下方按钮接入首个账号。')}
                  action={{
                    label: t('接入公众号'),
                    onSelect: openAddDialog,
                    variant: 'primary',
                  }}
                  presets={
                    <Button variant="ghost" size="sm" onClick={() => setActiveTab('guide')}>
                      {t('查看配置指引')}
                    </Button>
                  }
                />
              ) : (
                <Grid min="20rem">
                  {mergedAccounts.map((acc) => {
                    const encLabel =
                      acc.encryptMode === 'secure'
                        ? t('安全模式')
                        : acc.encryptMode === 'compatible'
                          ? t('兼容模式')
                          : t('明文模式');
                    const replyLabel =
                      acc.replyMode === 'customer_service' ? t('客服消息') : t('被动回复');
                    const fullUrl = buildWebhookCallbackUrl(acc.path);
                    const testState = testResults[acc.id];
                    const chatHref = `/scope/wechat-mp/${encodeURIComponent(acc.id)}`;
                    const tone = acc.startFailure
                      ? 'danger'
                      : acc.started && acc.open
                        ? 'ok'
                        : acc.started
                          ? 'progress'
                          : 'neutral';
                    const stateLabel = acc.startFailure
                      ? acc.startFailure.code
                      : acc.started && acc.open
                        ? t('已启动')
                        : acc.started
                          ? t('启动中')
                          : t('已停止');

                    return (
                      <Card key={acc.id}>
                        <CardHeader>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <CardTitle className="flex flex-wrap items-center gap-2">
                                <span>{acc.id}</span>
                                <StatusDot tone={tone}>{stateLabel}</StatusDot>
                              </CardTitle>
                              {acc.appId && (
                                <CardDescription>
                                  AppID: <CodeText>{acc.appId}</CodeText>
                                </CardDescription>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">{encLabel}</Badge>
                              <Badge variant="outline">{replyLabel}</Badge>
                              <Badge variant={acc.tokenActive ? 'default' : 'secondary'}>
                                {acc.tokenActive ? t('Token 有效') : t('Token 待刷新')}
                              </Badge>
                              {acc.encodingAESKeyConfigured && (
                                <Badge variant="secondary">{t('AES 已配')}</Badge>
                              )}
                            </div>
                          </div>
                        </CardHeader>

                        <CardContent>
                          <ContentStack gap="tight">
                            <div className="wx-webhook-box">
                              <div className="min-w-0 flex-1">
                                <CodeText className="break-all">{fullUrl}</CodeText>
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleCopy(`card-${acc.id}`, fullUrl)}
                              >
                                {copiedKey === `card-${acc.id}` ? <CheckIcon /> : <CopyIcon />}
                                {copiedKey === `card-${acc.id}` ? t('已复制') : t('复制')}
                              </Button>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                              <span>
                                Timeout: <CodeText>{acc.passiveReplyTimeoutMs}ms</CodeText>
                              </span>
                              <span>
                                Prefix: <CodeText>{acc.commandPrefix || '""'}</CodeText>
                              </span>
                            </div>

                            {acc.startFailure?.message && (
                              <Alert variant="destructive">
                                <AlertDescription>{acc.startFailure.message}</AlertDescription>
                              </Alert>
                            )}

                            {testState && (
                              <Alert variant={testState.ok ? 'success' : 'destructive'}>
                                <AlertDescription>
                                  {testState.ok
                                    ? `${t('测试')}: OK${testState.latencyMs ? ` (${testState.latencyMs}ms)` : ''}`
                                    : `${t('测试')}: ${testState.message ?? 'Failed'}`}
                                </AlertDescription>
                              </Alert>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => void handleToggleStart(acc.id, acc.instanceId, !acc.started)}
                              >
                                {acc.started ? <SquareIcon /> : <PlayIcon />}
                                {acc.started ? t('停止') : t('启动')}
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => void handleTest(acc.id)}
                              >
                                <ShieldCheckIcon />
                                {t('测试')}
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => openEditDialog(acc)}
                              >
                                <PencilIcon />
                                {t('编辑')}
                              </Button>

                              <Button asChild variant="outline" size="sm">
                                <a className="console-touch" href={chatHref}>
                                  <WechatIcon />
                                  {t('对话')}
                                </a>
                              </Button>

                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'remove',
                                    id: acc.id,
                                    instanceId: acc.instanceId,
                                  })
                                }
                              >
                                <TrashIcon />
                                {t('删除')}
                              </Button>
                            </div>
                          </ContentStack>
                        </CardContent>
                      </Card>
                    );
                  })}
                </Grid>
              )}
            </ContentStack>
          </TabsContent>

          <TabsContent value="guide">
            <Section
              title={t('微信公众平台「开发 → 基本配置」三步接入指引')}
              description={t('服务器地址 URL 预览')}
            >
              <ContentStack gap="stack">
                <div className="wx-hero-card">
                  <div className="wx-step-grid">
                    <div className="wx-step-card">
                      <ContentStack gap="tight">
                        <Badge className="wx-brand-pill w-fit">{t('1. 获取开发者凭证')}</Badge>
                        <p className="text-sm text-muted-foreground">
                          {t('前往微信公众平台「开发 → 基本配置」，复制 AppID 与 AppSecret，并将本机公网出口 IP 加入公众号 IP 白名单。')}
                        </p>
                      </ContentStack>
                    </div>

                    <div className="wx-step-card">
                      <ContentStack gap="tight">
                        <Badge className="wx-brand-pill w-fit">{t('2. 填写服务器地址 (URL)')}</Badge>
                        <p className="text-sm text-muted-foreground">
                          {t('将下方 Webhook URL、随机 Token 与 43 位 EncodingAESKey 填入「服务器配置」，再在本工作台创建账号。')}
                        </p>
                      </ContentStack>
                    </div>

                    <div className="wx-step-card">
                      <ContentStack gap="tight">
                        <Badge className="wx-brand-pill w-fit">{t('3. 对齐消息加解密方式')}</Badge>
                        <p className="text-sm text-muted-foreground">
                          {t('明文 / 兼容 / 安全模式须与公众号后台完全一致；被动回复超时建议保持 4500ms（微信官方 5 秒硬限）。')}
                        </p>
                      </ContentStack>
                    </div>
                  </div>
                </div>

                <Card>
                  <CardContent className="pt-4">
                    <ContentStack gap="stack">
                      <div className="wx-webhook-box">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <WebhookIcon />
                          <CodeText className="break-all">{defaultWebhookUrl}</CodeText>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCopy('guide-url', defaultWebhookUrl)}
                        >
                          {copiedKey === 'guide-url' ? <CheckIcon /> : <CopyIcon />}
                          {copiedKey === 'guide-url' ? t('已复制') : t('复制')}
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            try {
                              setGeneratedToken(generateVerificationToken(locale));
                            } catch (err) {
                              setNotice({
                                kind: 'error',
                                message: err instanceof Error ? err.message : String(err),
                              });
                            }
                          }}
                        >
                          <SparklesIcon />
                          {t('一键生成 Token（32 位）')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            try {
                              setGeneratedAesKey(generateEncodingAESKey(locale));
                            } catch (err) {
                              setNotice({
                                kind: 'error',
                                message: err instanceof Error ? err.message : String(err),
                              });
                            }
                          }}
                        >
                          <KeyRoundIcon />
                          {t('一键生成 EncodingAESKey（43 位）')}
                        </Button>
                      </div>

                      {generatedToken && (
                        <div className="wx-webhook-box">
                          <CodeText className="break-all">{generatedToken}</CodeText>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleCopy('gen-token', generatedToken)}
                          >
                            {copiedKey === 'gen-token' ? <CheckIcon /> : <CopyIcon />}
                            {copiedKey === 'gen-token' ? t('已复制') : t('复制')}
                          </Button>
                        </div>
                      )}

                      {generatedAesKey && (
                        <div className="wx-webhook-box">
                          <CodeText className="break-all">{generatedAesKey}</CodeText>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleCopy('gen-aes', generatedAesKey)}
                          >
                            {copiedKey === 'gen-aes' ? <CheckIcon /> : <CopyIcon />}
                            {copiedKey === 'gen-aes' ? t('已复制') : t('复制')}
                          </Button>
                        </div>
                      )}
                    </ContentStack>
                  </CardContent>
                </Card>
              </ContentStack>
            </Section>
          </TabsContent>
        </Tabs>
      </ContentStack>

      <AccountDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        defaults={defaults}
        editor={editor}
        busy={busyKey !== null}
        onSubmit={handleMutateAccount}
      />

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.kind === 'migration' ? t('确认迁移账号目录') : t('确认删除账号')
        }
        description={
          confirmAction?.kind === 'migration'
            ? t('检测到旧配置尚未纳入存储目录，确认将其导入托管存储并继续吗？')
            : t('确定移除账号 {0} 吗？移除后该公众号将停止接收 Webhook 消息。', confirmAction?.id ?? '')
        }
        variant={confirmAction?.kind === 'remove' ? 'destructive' : 'default'}
        onConfirm={handleConfirmExecute}
      />
    </div>
  );
}
