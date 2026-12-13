import { useCallback, useMemo, useState } from 'react';
import {
  Check,
  Filter,
  FlaskConical,
  Inbox,
  Layers,
  MessageSquareWarning,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { definePage } from '@zhin.js/console-contract';
import {
  pluginRpc,
  resolveSyncPluginId,
  useLocale,
  usePluginData,
} from '@zhin.js/client';
import {
  Badge,
  Banner,
  BotRailItem,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  RefreshControl,
  Segmented,
  SelectField,
  Separator,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tile,
  WorkbenchDrawer,
  WorkbenchHero,
  usePageChrome,
  useToast,
  type KeyValueItem,
  type PipelineStep,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
} from '@zhin.js/console-ui';
import type {
  ModerationCheckTextResult,
  ModerationConsoleStatus,
} from '../../src/console.js';
import type { ModerationReviewRecord } from '../../src/engine.js';
import type { Action, Severity } from '../../src/types.js';
import { contentModerationStyles } from './styles.js';

export const meta = definePage({
  title: '内容审核',
  titleI18n: { en: 'Content Moderation' },
  icon: 'ShieldAlert',
  order: 55,
  requiredPermissions: ['content-moderation:read'],
  keywords: {
    'zh-CN': ['敏感词', '过滤', '安全', '拦截'],
    en: ['moderation', 'filter', 'safety', 'lexicon', 'block'],
  },
});

type ConfirmActionState =
  | {
      readonly kind: 'reject';
      readonly id: string;
      readonly preview: string;
    }
  | {
      readonly kind: 'whitelist-remove';
      readonly targetType: 'user' | 'conversation';
      readonly targetId: string;
    };

type DrawerState =
  | { readonly kind: 'rule'; readonly initialWord?: string; readonly initialSeverity?: Exclude<Severity, 'pass'> }
  | { readonly kind: 'actions'; readonly severity: Severity }
  | { readonly kind: 'whitelist' }
  | null;

type BadgeVariant = 'warning' | 'destructive' | 'success' | 'neutral' | 'info' | 'outline';

const ALL_ACTIONS: readonly Action[] = ['allow', 'log', 'reply', 'redact', 'drop', 'recall'];
const ACTION_DESCRIPTIONS: Readonly<Record<Action, { readonly zh: string; readonly en: string }>> = {
  allow: { zh: '放行', en: 'Allow' },
  log: { zh: '记录日志', en: 'Log' },
  reply: { zh: '回复提醒', en: 'Reply' },
  redact: { zh: '敏感打码', en: 'Redact' },
  drop: { zh: '丢弃拦截', en: 'Drop' },
  recall: { zh: '撤回原消息', en: 'Recall' },
};

function formatTime(iso?: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || '-';
  return date.toLocaleString();
}

function severityBadgeVariant(severity: string | undefined): BadgeVariant {
  if (severity === 'critical' || severity === 'high') return 'destructive';
  if (severity === 'medium' || severity === 'low') return 'warning';
  return 'neutral';
}

function statusBadgeMeta(status: ModerationReviewRecord['status'] | undefined, isZh: boolean): {
  readonly label: string;
  readonly variant: BadgeVariant;
} {
  switch (status) {
    case 'pending':
      return { label: isZh ? '待人工复核' : 'Pending', variant: 'warning' };
    case 'flagged':
      return { label: isZh ? '规则标记' : 'Flagged', variant: 'info' };
    case 'blocked':
      return { label: isZh ? '已自动拦截' : 'Blocked', variant: 'destructive' };
    case 'approved':
      return { label: isZh ? '已放行' : 'Approved', variant: 'success' };
    case 'rejected':
      return { label: isZh ? '已驳回拦截' : 'Rejected', variant: 'neutral' };
    default:
      return { label: status ? String(status) : '-', variant: 'neutral' };
  }
}

export interface ContentModerationWorkbenchProps {
  readonly initialData?: Partial<ModerationConsoleStatus> | null;
  readonly initialTab?: 'queue' | 'whitelist' | 'rules';
  readonly initialCheckResult?: ModerationCheckTextResult;
  readonly locale?: 'zh-CN' | 'en';
}

export default function ContentModerationWorkbench({
  initialData,
  initialTab = 'queue',
  initialCheckResult,
  locale: localeOverride,
}: ContentModerationWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();

  const [pollMs, setPollMs] = useState(0);
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [queueFilter, setQueueFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);

  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [drawerSubmitting, setDrawerSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<Error | null>(null);

  const [wlType, setWlType] = useState<'user' | 'conversation'>('user');
  const [wlTargetId, setWlTargetId] = useState('');

  const [ruleWord, setRuleWord] = useState('');
  const [ruleSeverity, setRuleSeverity] = useState<Exclude<Severity, 'pass'>>('high');

  const [editActionsList, setEditActionsList] = useState<Action[]>(['drop']);

  const [sampleText, setSampleText] = useState('');
  const [sampleSender, setSampleSender] = useState('');
  const [testingText, setTestingText] = useState(false);
  const [checkResult, setCheckResult] = useState<ModerationCheckTextResult | null>(initialCheckResult ?? null);
  const [actionError, setActionError] = useState<Error | null>(null);

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'content-moderation' : resolvedId;

  const { state, data: queriedData, error, lastSuccessAt, refreshing, refresh, mutate } = usePluginData<ModerationConsoleStatus>(
    'status',
    undefined,
    { pollMs },
  );
  const data = queriedData ?? initialData;

  const openWhitelistDrawer = useCallback(() => {
    setWlType('user');
    setWlTargetId('');
    setDrawerError(null);
    setDrawer({ kind: 'whitelist' });
  }, []);

  const openRuleDrawer = useCallback((word = '', sev: Exclude<Severity, 'pass'> = 'high') => {
    setRuleWord(word);
    setRuleSeverity(sev);
    setDrawerError(null);
    setDrawer({ kind: 'rule', initialWord: word, initialSeverity: sev });
  }, []);

  const openActionsDrawer = useCallback((severity: Severity, currentActions: readonly Action[]) => {
    setEditActionsList(currentActions.length ? [...currentActions] : ['allow']);
    setDrawerError(null);
    setDrawer({ kind: 'actions', severity });
  }, []);

  const handleApprove = useCallback(async (id: string, addToWhitelist = false) => {
    setBusyId(id);
    setActionError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'approve', {
        id,
        addToWhitelist,
      });
      mutate(res.status);
      toast(
        addToWhitelist
          ? (isZh ? '已放行并加入白名单' : 'Approved and whitelisted')
          : (isZh ? '已批准放行' : 'Approved'),
      );
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setBusyId(null);
    }
  }, [pluginId, mutate, toast, isZh]);

  const handleAddWhitelist = useCallback(async () => {
    const trimmed = wlTargetId.trim();
    if (!trimmed) return;
    setDrawerSubmitting(true);
    setDrawerError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'whitelist-add', {
        targetType: wlType,
        targetId: trimmed,
      });
      mutate(res.status);
      setDrawer(null);
      setWlTargetId('');
      toast(isZh ? '白名单已更新' : 'Added to whitelist');
    } catch (caught) {
      setDrawerError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setDrawerSubmitting(false);
    }
  }, [pluginId, wlType, wlTargetId, mutate, toast, isZh]);

  const handleSaveRuleWord = useCallback(async () => {
    const trimmed = ruleWord.trim();
    if (!trimmed) return;
    setDrawerSubmitting(true);
    setDrawerError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'rule-word-add', {
        word: trimmed,
        severity: ruleSeverity,
      });
      mutate(res.status);
      setDrawer(null);
      setRuleWord('');
      toast(isZh ? `规则词「${trimmed}」已保存` : `Rule word "${trimmed}" saved`);
    } catch (caught) {
      setDrawerError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setDrawerSubmitting(false);
    }
  }, [pluginId, ruleWord, ruleSeverity, mutate, toast, isZh]);

  const handleSaveSeverityActions = useCallback(async () => {
    if (drawer?.kind !== 'actions' || editActionsList.length === 0) return;
    setDrawerSubmitting(true);
    setDrawerError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'rule-actions-update', {
        severity: drawer.severity,
        actions: editActionsList,
      });
      mutate(res.status);
      setDrawer(null);
      toast(isZh ? `已更新 ${drawer.severity} 级处置动作` : `Updated actions for ${drawer.severity}`);
    } catch (caught) {
      setDrawerError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setDrawerSubmitting(false);
    }
  }, [drawer, editActionsList, pluginId, mutate, toast, isZh]);

  const handleRemoveRuleWord = useCallback(async (word: string) => {
    setBusyId(`word:${word}`);
    setActionError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'rule-word-remove', { word });
      mutate(res.status);
      toast(isZh ? `已移除规则词「${word}」` : `Removed rule "${word}"`);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setBusyId(null);
    }
  }, [pluginId, mutate, toast, isZh]);

  const handleWhitelistSender = useCallback(async (rowId: string, senderId: string) => {
    setBusyId(rowId);
    setActionError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'whitelist-add', {
        targetType: 'user',
        targetId: senderId,
      });
      mutate(res.status);
      toast(isZh ? '已加入白名单' : 'Added to whitelist');
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setBusyId(null);
    }
  }, [pluginId, mutate, toast, isZh]);

  const handleCheckText = useCallback(async () => {
    const trimmed = sampleText.trim();
    if (!trimmed) return;
    setTestingText(true);
    setActionError(null);
    try {
      const result = await pluginRpc<ModerationCheckTextResult>(pluginId, 'check-text', {
        text: trimmed,
        direction: 'inbound',
        ...(sampleSender.trim() ? { sender: sampleSender.trim() } : {}),
      });
      setCheckResult(result);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setTestingText(false);
    }
  }, [pluginId, sampleText, sampleSender]);

  const handleConfirmExecute = useCallback(async () => {
    if (!confirmAction) return;
    if (confirmAction.kind === 'reject') {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'reject', {
        id: confirmAction.id,
      });
      mutate(res.status);
      toast(isZh ? '已拦截并处置该条目' : 'Item rejected');
      return;
    }
    const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'whitelist-remove', {
      targetType: confirmAction.targetType,
      targetId: confirmAction.targetId,
    });
    mutate(res.status);
    toast(isZh ? '已移出白名单' : 'Removed from whitelist');
  }, [confirmAction, pluginId, mutate, toast, isZh]);

  const refreshProps = useMemo(
    () => ({
      onRefresh: refresh,
      updatedAt: lastSuccessAt,
      refreshing,
      intervalMs: pollMs,
      onIntervalChange: setPollMs,
    }),
    [refresh, lastSuccessAt, refreshing, pollMs],
  );

  const hasShell = usePageChrome({
    title: isZh ? '内容审核' : 'Content Moderation',
    refresh: refreshProps,
  });

  if (state === 'loading' && !data) {
    return <LoadingBlock label={isZh ? '正在读取内容审核状态与队列...' : 'Loading moderation state...'} />;
  }

  if (!data) {
    const activeErr = error ?? actionError;
    return (
      <ErrorAlert
        error={activeErr ? activeErr.message : (isZh ? '无法读取内容审核状态' : 'Moderation status unavailable')}
        onRetry={() => void refresh()}
      />
    );
  }

  const allQueue = Array.isArray(data.reviewQueue) ? data.reviewQueue : [];
  const groupBuckets = new Map<string, { total: number; pending: number }>();
  for (const item of allQueue) {
    const g = item.group || '-';
    const prev = groupBuckets.get(g) ?? { total: 0, pending: 0 };
    groupBuckets.set(g, {
      total: prev.total + 1,
      pending: prev.pending + (item.source === 'group-review' && item.status === 'pending' ? 1 : 0),
    });
  }

  const filteredQueue = allQueue.filter(item => {
    if (selectedGroup !== null && (item.group || '-') !== selectedGroup) return false;
    const isPending = item.source === 'group-review' && item.status === 'pending';
    if (queueFilter === 'open') return isPending;
    if (queueFilter === 'resolved') return !isPending;
    return true;
  });

  const rawStats = data.stats;
  const stats = {
    scanned: rawStats?.scanned ?? 0,
    passed: rawStats?.passed ?? 0,
    flagged: rawStats?.flagged ?? 0,
    blocked: rawStats?.blocked ?? 0,
    approved: rawStats?.approved ?? 0,
    rejected: rawStats?.rejected ?? 0,
  };
  const whitelistUsers = Array.isArray(data.whitelist?.userIds) ? data.whitelist.userIds : [];
  const whitelistConvs = Array.isArray(data.whitelist?.conversationIds) ? data.whitelist.conversationIds : [];
  const combinedWhitelist = [
    ...whitelistUsers.map(item => ({ ...item, typeLabel: isZh ? '用户 ID' : 'User' })),
    ...whitelistConvs.map(item => ({ ...item, typeLabel: isZh ? '群 / 会话' : 'Conversation' })),
  ];
  const bypassPermits = Array.isArray(data.rules?.bypassPermits) ? data.rules.bypassPermits : [];
  const providers = Array.isArray(data.providers) ? data.providers : [];
  const runtimeWords = Array.isArray(data.runtimeWords) ? data.runtimeWords : [];
  const pendingReviewsCount = data.pendingReviewsCount ?? 0;
  const resolvedCount = Math.max(0, allQueue.length - pendingReviewsCount);
  const whitelistCount = data.whitelistCount ?? combinedWhitelist.length;
  const providersCount = data.providersCount ?? providers.length;
  const sensitivity = data.sensitivity ?? '-';
  const enabledFlag = data.enabled !== false;

  const heroStatus: WorkbenchHeroStatus = !enabledFlag
    ? { label: isZh ? '审核已停用' : 'Disabled', tone: 'idle', pulse: false }
    : pendingReviewsCount > 0
      ? { label: isZh ? `待复核 ${pendingReviewsCount} 条` : `${pendingReviewsCount} Pending`, tone: 'warning', pulse: true }
      : { label: isZh ? '防护运行中' : 'Active Guard', tone: 'online', pulse: true };

  const heroMetrics: WorkbenchHeroMetric[] = [
    {
      label: isZh ? '待人工复核' : 'Pending Reviews',
      value: pendingReviewsCount,
      hint: isZh ? `队列 ${allQueue.length} · 已放行 ${stats.approved}` : `${allQueue.length} queued · ${stats.approved} approved`,
      tone: pendingReviewsCount > 0 ? 'warning' : 'default',
    },
    {
      label: isZh ? '累计拦截 / 驳回' : 'Blocked / Rejected',
      value: stats.blocked + stats.rejected,
      hint: isZh ? `扫描 ${stats.scanned} · 标记 ${stats.flagged}` : `Scanned ${stats.scanned} · Flagged ${stats.flagged}`,
      tone: stats.blocked + stats.rejected > 0 ? 'danger' : 'default',
    },
    {
      label: isZh ? '免检白名单' : 'Whitelist Entries',
      value: whitelistCount,
      hint: isZh ? `${whitelistUsers.length} 用户 · ${whitelistConvs.length} 群/会话` : `${whitelistUsers.length} users · ${whitelistConvs.length} convs`,
    },
    {
      label: isZh ? '审核源引擎' : 'Providers',
      value: providersCount,
      hint: `${isZh ? '灵敏度' : 'Sensitivity'}: ${sensitivity}`,
      tone: enabledFlag ? 'success' : 'default',
    },
  ];

  const pipelineSteps: PipelineStep[] = [
    {
      id: 'inbound',
      icon: <Inbox />,
      title: isZh ? '入站消息' : 'Inbound Message',
      subtitle: data.rules?.inboundEnabled !== false
        ? (isZh ? '入站与白名单分流已启用' : 'Inbound & bypass gate active')
        : (isZh ? '入站扫描已关闭' : 'Inbound scan off'),
      value: `${stats.scanned} ${isZh ? '条已扫描' : 'scanned'}`,
      status: data.rules?.inboundEnabled !== false ? 'ready' : 'idle',
    },
    {
      id: 'lexicon',
      icon: <Layers />,
      title: isZh ? '敏感词/规则引擎' : 'Lexicon & Rules',
      subtitle: isZh
        ? `${providersCount} 引擎 · ${runtimeWords.length} 动态词`
        : `${providersCount} providers · ${runtimeWords.length} runtime words`,
      value: `${stats.flagged} ${isZh ? '条命中标记' : 'flagged'}`,
      status: providersCount > 0 || runtimeWords.length > 0 ? 'active' : 'idle',
    },
    {
      id: 'ai',
      icon: <Sparkles />,
      title: isZh ? 'AI 语义审核' : 'AI Semantic Review',
      subtitle: isZh
        ? `群聊监管 ${(data.rules?.groupModerationCount ?? 0)} 个群`
        : `${data.rules?.groupModerationCount ?? 0} group(s) monitored`,
      value: `${pendingReviewsCount} ${isZh ? '条待复核' : 'pending'}`,
      status: pendingReviewsCount > 0 ? 'warning' : (data.rules?.groupModerationCount ?? 0) > 0 ? 'ready' : 'idle',
    },
    {
      id: 'outcome',
      icon: <ShieldCheck />,
      title: isZh ? '放行/拦截/入队' : 'Allow / Block / Queue',
      subtitle: isZh
        ? `放行 ${stats.passed + stats.approved} · 拦截 ${stats.blocked + stats.rejected}`
        : `Allow ${stats.passed + stats.approved} · Block ${stats.blocked + stats.rejected}`,
      value: `${stats.blocked + stats.rejected} ${isZh ? '次拦截' : 'blocked'}`,
      status: stats.blocked + stats.rejected > 0 ? 'danger' : 'ready',
    },
  ];

  const rulesKv: KeyValueItem[] = [
    {
      key: 'onError',
      label: isZh ? '审核源异常策略' : 'On Provider Error',
      value: <CodeText>{data.rules?.onError ?? 'open'}</CodeText>,
    },
    {
      key: 'maskChar',
      label: isZh ? '打码掩码字符' : 'Redaction Mask',
      value: <CodeText>{data.rules?.maskChar ?? '*'}</CodeText>,
    },
    {
      key: 'inbound',
      label: isZh ? '入站消息扫描' : 'Inbound Scan',
      value: (
        <StatusBadge status={data.rules?.inboundEnabled !== false ? 'ok' : 'neutral'}>
          {data.rules?.inboundEnabled !== false ? (isZh ? '已开启' : 'Enabled') : (isZh ? '已关闭' : 'Disabled')}
        </StatusBadge>
      ),
    },
    {
      key: 'outbound',
      label: isZh ? '出站消息扫描' : 'Outbound Scan',
      value: (
        <StatusBadge status={data.rules?.outboundEnabled !== false && !data.rules?.outboundBypass ? 'ok' : 'neutral'}>
          {data.rules?.outboundEnabled !== false && !data.rules?.outboundBypass
            ? (isZh ? '已开启' : 'Enabled')
            : (isZh ? '已豁免 / 关闭' : 'Bypassed')}
        </StatusBadge>
      ),
    },
    {
      key: 'bypass',
      label: isZh ? '内置权限豁免' : 'Role Bypass',
      value: bypassPermits.length ? bypassPermits.join(', ') : (isZh ? '无' : 'None'),
    },
    {
      key: 'groupMod',
      label: isZh ? '群内智能监管场景' : 'Group AI Review',
      value: `${data.rules?.groupModerationCount ?? 0} ${isZh ? '个群' : 'groups'}`,
    },
  ];

  const severityRows = Object.entries(data.rules?.actions ?? {});

  const selectRailScope = (filter: 'all' | 'open' | 'resolved', group: string | null) => {
    setQueueFilter(filter);
    setSelectedGroup(group);
    setActiveTab('queue');
  };

  return (
    <ContentStack gap="section" className="zhin-cm-wb">
      <style>{contentModerationStyles}</style>

      <WorkbenchHero
        tone="indigo"
        icon={<ShieldAlert />}
        title={isZh ? '内容审核工作台' : 'Content Moderation Workbench'}
        subtitle={
          isZh
            ? '多源违禁词扫描、AI 群规语义复核队列、动态白名单与分级处置规则中心'
            : 'Multi-source lexicon scan, AI semantic review queue, dynamic whitelist, and severity policies'
        }
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{isZh ? '灵敏度' : 'Sensitivity'}: {sensitivity}</Badge>
            <Badge variant="neutral">{providersCount} {isZh ? '个审核源' : 'Providers'}</Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void refresh()}
              className="console-touch"
            >
              <RefreshCw />
              {isZh ? '刷新队列' : 'Refresh'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openWhitelistDrawer}
              className="console-touch"
            >
              <UserPlus />
              {isZh ? '添加白名单' : 'Add Whitelist'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openRuleDrawer()}
              className="console-touch"
            >
              <Plus />
              {isZh ? '新增敏感词规则' : 'Add Rule'}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {!hasShell ? (
        <div className="zhin-cm-card-head-row">
          <RefreshControl {...refreshProps} />
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '操作提示' : 'Request failed')}
          onRetry={() => void refresh()}
        />
      ) : null}

      <PipelineFlow
        title={isZh ? '实时内容审核链路' : 'Moderation Pipeline'}
        description={
          isZh
            ? '入站与出站消息依次经过规则词库匹配与 AI 群规语义审核，按严重等级执行放行、拦截或入队复核'
            : 'Inbound and outbound traffic flows through lexicon matching and AI review before enforcement'
        }
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="zhin-cm-rail-head">
            <span className="zhin-cm-rail-title">{isZh ? '队列与分群筛选' : 'Queue & Group Filter'}</span>
            <Badge variant="neutral">{allQueue.length}</Badge>
          </div>
        )}
        rail={(
          <ContentStack gap="tight">
            <BotRailItem
              icon={<Inbox />}
              title={isZh ? '全部审核记录' : 'All Queue Items'}
              subtitle={isZh ? '入站规则 + 群聊语义' : 'Rules + group AI'}
              badge={<Badge variant="neutral">{allQueue.length}</Badge>}
              selected={selectedGroup === null && queueFilter === 'all'}
              onClick={() => selectRailScope('all', null)}
            />
            <BotRailItem
              icon={<MessageSquareWarning />}
              title={isZh ? '待人工复核' : 'Pending Review'}
              subtitle={isZh ? '需人工裁决或撤回' : 'Needs operator decision'}
              status={{
                tone: pendingReviewsCount > 0 ? 'warning' : 'online',
                pulse: pendingReviewsCount > 0,
                label: pendingReviewsCount > 0 ? (isZh ? '有待审' : 'Pending') : (isZh ? '已清空' : 'Clear'),
              }}
              badgeCount={pendingReviewsCount}
              selected={selectedGroup === null && queueFilter === 'open'}
              onClick={() => selectRailScope('open', null)}
            />
            <BotRailItem
              icon={<ShieldCheck />}
              title={isZh ? '已处置 / 已拦截' : 'Resolved / Blocked'}
              subtitle={isZh ? '规则执行或复核完成' : 'Executed or resolved'}
              badge={<Badge variant="neutral">{resolvedCount}</Badge>}
              selected={selectedGroup === null && queueFilter === 'resolved'}
              onClick={() => selectRailScope('resolved', null)}
            />

            {groupBuckets.size > 0 ? (
              <>
                <span className="zhin-cm-rail-group-label">
                  {isZh ? '按群 / 会话筛选' : 'Filter by Group / Conv'}
                </span>
                {[...groupBuckets.entries()].map(([groupId, counts]) => (
                  <BotRailItem
                    key={groupId}
                    icon={<Users />}
                    title={groupId}
                    subtitle={
                      counts.pending > 0
                        ? (isZh ? `${counts.pending} 条待复核` : `${counts.pending} pending`)
                        : (isZh ? '无待复核' : 'No pending')
                    }
                    status={{
                      tone: counts.pending > 0 ? 'warning' : 'idle',
                      pulse: counts.pending > 0,
                      label: groupId,
                    }}
                    badge={<Badge variant="neutral">{counts.total}</Badge>}
                    selected={selectedGroup === groupId}
                    onClick={() => selectRailScope('all', groupId)}
                  />
                ))}
              </>
            ) : null}
          </ContentStack>
        )}
        railFooter={(
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => openRuleDrawer()}
            className="w-full console-touch"
          >
            <Plus />
            {isZh ? '新增敏感词' : 'New Rule Word'}
          </Button>
        )}
        stage={(
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList>
              <TabsTrigger value="queue">
                <span>{isZh ? '待审队列' : 'Review Queue'}</span>
                <Badge variant={pendingReviewsCount > 0 ? 'warning' : 'neutral'}>{filteredQueue.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="whitelist">
                <span>{isZh ? '白名单管理' : 'Whitelist'}</span>
                <Badge variant="neutral">{whitelistCount}</Badge>
              </TabsTrigger>
              <TabsTrigger value="rules">
                <span>{isZh ? '规则词库与试测' : 'Rules & Dry-run'}</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="queue">
              <Card>
                <CardHeader>
                  <div className="zhin-cm-card-head-row">
                    <div>
                      <CardTitle>{isZh ? '待审核与命中复核队列' : 'Review & Flagged Message Queue'}</CardTitle>
                      <CardDescription>
                        {selectedGroup
                          ? (isZh ? `当前筛选会话：${selectedGroup}` : `Filtered by conversation: ${selectedGroup}`)
                          : (isZh
                              ? '对群聊 AI 待审条目支持一键通过、驳回拦截或加白豁免'
                              : 'Approve, reject/recall flagged messages, or add senders to whitelist')}
                      </CardDescription>
                    </div>
                    <div className="zhin-cm-actions-row">
                      {selectedGroup !== null ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedGroup(null)}
                          className="console-touch"
                        >
                          <Filter />
                          {isZh ? '清除会话筛选' : 'Clear Group'}
                        </Button>
                      ) : null}
                      <Segmented
                        aria-label={isZh ? '队列状态筛选' : 'Filter queue'}
                        value={queueFilter}
                        onValueChange={val => setQueueFilter(val as 'all' | 'open' | 'resolved')}
                        options={[
                          { value: 'all', label: isZh ? '全部' : 'All' },
                          { value: 'open', label: isZh ? '待处置' : 'Open' },
                          { value: 'resolved', label: isZh ? '已处置' : 'Resolved' },
                        ]}
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {filteredQueue.length > 0 ? (
                    <ContentStack gap="stack">
                      {filteredQueue.map(item => {
                        const badge = statusBadgeMeta(item.status, isZh);
                        const isLivePending = item.source === 'group-review' && item.status === 'pending';
                        const itemBusy = busyId === item.id;
                        const senderWhitelisted = Boolean(item.sender && whitelistUsers.some(w => w.id === item.sender));
                        return (
                          <div key={item.id} className="zhin-cm-queue-card">
                            <div className="zhin-cm-queue-head">
                              <div className="zhin-cm-queue-badges">
                                <Badge variant={badge.variant}>{badge.label}</Badge>
                                <Badge variant={severityBadgeVariant(item.severity)}>
                                  {item.severity}
                                </Badge>
                                <Badge variant="outline">{item.rule}</Badge>
                              </div>
                              <span className="zhin-cm-muted">{formatTime(item.timestamp)}</span>
                            </div>

                            <p className="zhin-cm-queue-msg">{item.message || '-'}</p>

                            <div className="zhin-cm-queue-foot">
                              <div className="zhin-cm-queue-meta">
                                <span>{isZh ? '发送者' : 'Sender'}: <CodeText>{item.sender || '-'}</CodeText></span>
                                <span>{isZh ? '群/会话' : 'Group'}: <CodeText>{item.group || '-'}</CodeText></span>
                              </div>

                              {isLivePending ? (
                                <div className="zhin-cm-actions-row">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="soft"
                                    disabled={itemBusy}
                                    loading={itemBusy}
                                    onClick={() => void handleApprove(item.id, false)}
                                    className="console-touch"
                                  >
                                    <Check />
                                    {isZh ? '通过' : 'Approve'}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive-outline"
                                    disabled={itemBusy}
                                    onClick={() =>
                                      setConfirmAction({
                                        kind: 'reject',
                                        id: item.id,
                                        preview: (item.message ?? '').slice(0, 60),
                                      })
                                    }
                                    className="console-touch"
                                  >
                                    <X />
                                    {isZh ? '拦截' : 'Reject'}
                                  </Button>
                                  {item.sender ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={itemBusy}
                                      onClick={() => void handleApprove(item.id, true)}
                                      className="console-touch"
                                    >
                                      <UserPlus />
                                      {isZh ? '加白' : 'Whitelist'}
                                    </Button>
                                  ) : null}
                                </div>
                              ) : (
                                <div className="zhin-cm-actions-row">
                                  <span className="zhin-cm-muted">
                                    {item.source === 'rule-scan'
                                      ? (isZh ? '动作已执行' : 'Executed')
                                      : (isZh ? '已处置' : 'Resolved')}
                                  </span>
                                  {item.source === 'rule-scan' && item.sender && !senderWhitelisted ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={itemBusy}
                                      loading={itemBusy}
                                      onClick={() => void handleWhitelistSender(item.id, item.sender)}
                                      className="console-touch"
                                    >
                                      <UserPlus />
                                      {isZh ? '加白' : 'Whitelist'}
                                    </Button>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </ContentStack>
                  ) : (
                    <EmptyState
                      icon={ShieldCheck}
                      title={isZh ? '暂无匹配的审核记录' : 'No moderation items'}
                      description={
                        isZh
                          ? '触发词库拦截或群聊 AI 复核的消息将实时显示在这里，供管理员快速处置。'
                          : 'Rule hits and group AI review items appear here for operator review.'
                      }
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="whitelist">
              <Card>
                <CardHeader>
                  <div className="zhin-cm-card-head-row">
                    <div>
                      <CardTitle>{isZh ? '免检白名单列表' : 'Whitelist Management'}</CardTitle>
                      <CardDescription>
                        {isZh
                          ? '白名单内的用户与群聊跳过入站内容扫描与群规语义复核'
                          : 'Whitelisted users and conversations bypass inbound scan and group review'}
                      </CardDescription>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={openWhitelistDrawer}
                      className="console-touch"
                    >
                      <Plus />
                      {isZh ? '新增白名单' : 'Add Entry'}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {combinedWhitelist.length > 0 ? (
                    <Table density="compact">
                      <TableHeader>
                        <TableRow>
                          <TableHead>{isZh ? '目标类型' : 'Target Type'}</TableHead>
                          <TableHead>{isZh ? '目标 ID' : 'Target ID'}</TableHead>
                          <TableHead>{isZh ? '来源' : 'Source'}</TableHead>
                          <TableHead>{isZh ? '操作' : 'Action'}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {combinedWhitelist.map(entry => (
                          <TableRow key={`${entry.targetType}-${entry.id}`}>
                            <TableCell>
                              <Badge variant={entry.targetType === 'user' ? 'info' : 'secondary'}>
                                {entry.typeLabel}
                              </Badge>
                            </TableCell>
                            <TableCell><CodeText>{entry.id}</CodeText></TableCell>
                            <TableCell>
                              <Badge variant={entry.source === 'runtime' ? 'success' : 'outline'}>
                                {entry.source === 'runtime'
                                  ? (isZh ? '动态添加' : 'Runtime')
                                  : (isZh ? '静态配置' : 'Config')}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <Button
                                type="button"
                                size="sm"
                                variant="danger-text"
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'whitelist-remove',
                                    targetType: entry.targetType,
                                    targetId: entry.id,
                                  })
                                }
                                className="console-touch"
                              >
                                <Trash2 />
                                {isZh ? '移出' : 'Remove'}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <EmptyState
                      icon={UserCheck}
                      title={isZh ? '白名单为空' : 'Whitelist is empty'}
                      description={isZh ? '点击「新增白名单」添加免检用户或群聊 ID。' : 'Add trusted users or conversation IDs to skip moderation.'}
                      action={
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={openWhitelistDrawer}
                          className="console-touch"
                        >
                          <Plus />
                          {isZh ? '新增白名单' : 'Add Entry'}
                        </Button>
                      }
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="rules">
              <Grid min="22rem">
                <Card>
                  <CardHeader>
                    <div className="zhin-cm-card-head-row">
                      <div className="zhin-cm-card-identity">
                        <Tile tone={4} size="sm"><SlidersHorizontal /></Tile>
                        <div>
                          <CardTitle>{isZh ? '规则词库与分级动作矩阵' : 'Lexicon Rules & Severity Matrix'}</CardTitle>
                          <CardDescription>
                            {isZh ? '管理运行时自定义敏感词、处置动作链与审核源状态' : 'Manage runtime sensitive words, severity action chains, and providers'}
                          </CardDescription>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openRuleDrawer()}
                        className="console-touch"
                      >
                        <Plus />
                        {isZh ? '新增规则' : 'Add Rule'}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <KeyValueList items={rulesKv} columns={2} />
                      <Separator />

                      {severityRows.length > 0 ? (
                        <Table density="compact">
                          <TableHeader>
                            <TableRow>
                              <TableHead>{isZh ? '严重等级' : 'Severity'}</TableHead>
                              <TableHead>{isZh ? '处置动作链' : 'Actions'}</TableHead>
                              <TableHead>{isZh ? '调整' : 'Edit'}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {severityRows.map(([severity, actions]) => {
                              const actList = Array.isArray(actions) ? (actions as Action[]) : [];
                              return (
                                <TableRow key={severity}>
                                  <TableCell><CodeText>{severity}</CodeText></TableCell>
                                  <TableCell>
                                    <div className="zhin-cm-actions-row">
                                      {actList.map(act => (
                                        <Badge key={act} variant="outline">{act}</Badge>
                                      ))}
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => openActionsDrawer(severity as Severity, actList)}
                                      className="console-touch"
                                    >
                                      <Pencil />
                                      {isZh ? '编辑' : 'Edit'}
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      ) : null}

                      <Separator />
                      <div className="zhin-cm-card-head-row">
                        <span className="zhin-cm-rail-title">
                          {isZh ? `运行时自定义敏感词 (${runtimeWords.length})` : `Runtime Custom Words (${runtimeWords.length})`}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openRuleDrawer()}
                          className="console-touch"
                        >
                          <Plus />
                          {isZh ? '添加词条' : 'Add Word'}
                        </Button>
                      </div>

                      {runtimeWords.length > 0 ? (
                        <Table density="compact">
                          <TableHeader>
                            <TableRow>
                              <TableHead>{isZh ? '敏感词' : 'Word'}</TableHead>
                              <TableHead>{isZh ? '严重度' : 'Severity'}</TableHead>
                              <TableHead>{isZh ? '操作' : 'Action'}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {runtimeWords.map((entry) => (
                              <TableRow key={entry.word}>
                                <TableCell><CodeText>{entry.word}</CodeText></TableCell>
                                <TableCell>
                                  <Badge variant={severityBadgeVariant(entry.severity)}>
                                    {entry.severity}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  <div className="zhin-cm-actions-row">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => openRuleDrawer(entry.word, entry.severity)}
                                      className="console-touch"
                                    >
                                      <Pencil />
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="danger-text"
                                      loading={busyId === `word:${entry.word}`}
                                      onClick={() => void handleRemoveRuleWord(entry.word)}
                                      className="console-touch"
                                    >
                                      <Trash2 />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <span className="zhin-cm-muted">
                          {isZh ? '尚未添加动态词条，可点击上方按钮即时补充敏感词规则。' : 'No runtime custom words yet.'}
                        </span>
                      )}

                      {providers.length > 0 ? (
                        <Table density="compact">
                          <TableHeader>
                            <TableRow>
                              <TableHead>{isZh ? '审核源 ID' : 'Provider ID'}</TableHead>
                              <TableHead>{isZh ? '类型' : 'Type'}</TableHead>
                              <TableHead>{isZh ? '容错' : 'On Error'}</TableHead>
                              <TableHead>{isZh ? '状态' : 'Enabled'}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {providers.map(provider => (
                              <TableRow key={provider.id}>
                                <TableCell><CodeText>{provider.id}</CodeText></TableCell>
                                <TableCell>{provider.type}</TableCell>
                                <TableCell>{provider.onError}</TableCell>
                                <TableCell>
                                  <StatusBadge status={provider.enabled ? 'ok' : 'neutral'}>
                                    {provider.enabled ? (isZh ? '启用' : 'On') : (isZh ? '停用' : 'Off')}
                                  </StatusBadge>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <div className="zhin-cm-card-identity">
                      <Tile tone={2} size="sm"><FlaskConical /></Tile>
                      <div>
                        <CardTitle>{isZh ? '策略干跑试测 (Dry-run)' : 'Dry-run Text Check'}</CardTitle>
                        <CardDescription>
                          {isZh ? '测试文本将命中哪些审核源及触发何种处置，不产生真实拦截记录' : 'Simulate rule matching without mutating queue stats'}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <FormField label={isZh ? '测试消息正文' : 'Sample Text'} required htmlFor="mod-sample-text">
                        <Textarea
                          id="mod-sample-text"
                          value={sampleText}
                          placeholder={isZh ? '输入一段待检验文本...' : 'Enter sample text to inspect...'}
                          onChange={event => setSampleText(event.target.value)}
                        />
                      </FormField>
                      <FormField label={isZh ? '可选发送者 ID' : 'Optional Sender ID'} htmlFor="mod-sample-sender">
                        <Input
                          id="mod-sample-sender"
                          value={sampleSender}
                          placeholder={isZh ? '用于模拟用户上下文' : 'Optional sender context'}
                          onChange={event => setSampleSender(event.target.value)}
                        />
                      </FormField>
                      <div className="zhin-cm-card-head-row">
                        <span className="zhin-cm-muted">
                          {isZh ? '即时验证敏感词库命中情况' : 'Evaluates current providers and runtime words'}
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!sampleText.trim()}
                          loading={testingText}
                          onClick={() => void handleCheckText()}
                          className="console-touch"
                        >
                          <FlaskConical />
                          {isZh ? '执行试测' : 'Run Check'}
                        </Button>
                      </div>

                      {checkResult ? (
                        <Banner tone={checkResult.decision === 'allow' ? 'neutral' : 'danger'}>
                          <ContentStack gap="tight">
                            <div className="zhin-cm-card-head-row">
                              <span className="zhin-cm-verdict-title">
                                {checkResult.decisionI18n?.[isZh ? 'zh-CN' : 'en'] ?? checkResult.message}
                              </span>
                              <Badge variant={checkResult.passed ? 'success' : 'warning'}>
                                {checkResult.severityI18n?.[isZh ? 'zh-CN' : 'en'] ?? checkResult.severity}
                              </Badge>
                            </div>
                            <KeyValueList
                              columns={2}
                              items={[
                                { key: 'hits', label: isZh ? '命中片段' : 'Matched Hits', value: checkResult.hitsText || '-' },
                                { key: 'sources', label: isZh ? '命中审核源' : 'Sources', value: checkResult.sourcesText || '-' },
                                {
                                  key: 'actions',
                                  label: isZh ? '模拟动作' : 'Configured Actions',
                                  value:
                                    checkResult.actionsI18n?.[isZh ? 'zh-CN' : 'en'] ??
                                    (Array.isArray(checkResult.actions) ? checkResult.actions.join(', ') : '-'),
                                },
                              ]}
                            />
                          </ContentStack>
                        </Banner>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                </Card>
              </Grid>
            </TabsContent>
          </Tabs>
        )}
      />

      <WorkbenchDrawer
        open={drawer !== null}
        onOpenChange={(open) => {
          if (!open && !drawerSubmitting) {
            setDrawer(null);
            setDrawerError(null);
          }
        }}
        title={
          drawer?.kind === 'whitelist'
            ? (isZh ? '新增免检白名单' : 'Add Whitelist Entry')
            : drawer?.kind === 'actions'
              ? (isZh ? `编辑 ${drawer.severity} 级处置动作` : `Edit Actions (${drawer.severity})`)
              : drawer?.initialWord
                ? (isZh ? '编辑敏感词规则' : 'Edit Rule Word')
                : (isZh ? '新增敏感词规则' : 'Add Rule Word')
        }
        description={
          drawer?.kind === 'whitelist'
            ? (isZh ? '添加后立即生效，免除入站扫描与群聊 AI 复核。' : 'Takes effect immediately for inbound moderation bypass.')
            : drawer?.kind === 'actions'
              ? (isZh ? '选择该严重等级命中后按顺序执行的处置动作。' : 'Choose the actions executed when this severity matches.')
              : (isZh ? '实时添加到运行时词库，即时生效于入站/出站扫描与试测。' : 'Applies immediately to inbound/outbound scan and dry-run check.')
        }
        footer={(
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={drawerSubmitting}
              onClick={() => {
                setDrawerError(null);
                setDrawer(null);
              }}
              className="console-touch"
            >
              {isZh ? '取消' : 'Cancel'}
            </Button>
            {drawer?.kind === 'whitelist' ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!wlTargetId.trim()}
                loading={drawerSubmitting}
                onClick={() => void handleAddWhitelist()}
                className="console-touch"
              >
                {isZh ? '保存白名单' : 'Save'}
              </Button>
            ) : drawer?.kind === 'actions' ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={editActionsList.length === 0}
                loading={drawerSubmitting}
                onClick={() => void handleSaveSeverityActions()}
                className="console-touch"
              >
                {isZh ? '保存动作链' : 'Save Actions'}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!ruleWord.trim()}
                loading={drawerSubmitting}
                onClick={() => void handleSaveRuleWord()}
                className="console-touch"
              >
                {isZh ? '保存规则词' : 'Save Rule'}
              </Button>
            )}
          </>
        )}
      >
        <ContentStack gap="stack">
          {drawerError ? <ErrorAlert error={drawerError.message} /> : null}

          {drawer?.kind === 'whitelist' ? (
            <>
              <FormField label={isZh ? '白名单类型' : 'Target Type'} htmlFor="mod-wl-type">
                <SelectField
                  id="mod-wl-type"
                  value={wlType}
                  onValueChange={val => setWlType(val === 'conversation' ? 'conversation' : 'user')}
                  options={[
                    { value: 'user', label: isZh ? '用户 ID' : 'User ID' },
                    { value: 'conversation', label: isZh ? '群 / 会话 ID' : 'Conversation ID' },
                  ]}
                />
              </FormField>
              <FormField label={isZh ? '目标 ID' : 'Target ID'} required htmlFor="mod-wl-id">
                <Input
                  id="mod-wl-id"
                  value={wlTargetId}
                  placeholder={wlType === 'user' ? 'u12345' : 'group-1001'}
                  onChange={event => setWlTargetId(event.target.value)}
                />
              </FormField>
            </>
          ) : drawer?.kind === 'actions' ? (
            <FormField label={isZh ? '启用处置动作（可多选）' : 'Enabled Actions'}>
              <div className="zhin-cm-chip-wrap">
                {ALL_ACTIONS.map((action) => {
                  const active = editActionsList.includes(action);
                  return (
                    <Chip
                      key={action}
                      pressed={active}
                      onPressedChange={(next) => {
                        setEditActionsList((prev) =>
                          next
                            ? (prev.includes(action) ? prev : [...prev, action])
                            : prev.filter((item) => item !== action),
                        );
                      }}
                    >
                      {isZh ? `${ACTION_DESCRIPTIONS[action].zh} (${action})` : `${ACTION_DESCRIPTIONS[action].en} (${action})`}
                    </Chip>
                  );
                })}
              </div>
            </FormField>
          ) : (
            <>
              <FormField label={isZh ? '敏感词 / 短语' : 'Rule Word / Phrase'} required htmlFor="mod-rule-word">
                <Input
                  id="mod-rule-word"
                  value={ruleWord}
                  placeholder={isZh ? '输入违禁词或匹配短语...' : 'Enter sensitive word...'}
                  onChange={event => setRuleWord(event.target.value)}
                />
              </FormField>
              <FormField label={isZh ? '命中严重等级' : 'Severity Level'} htmlFor="mod-rule-severity">
                <SelectField
                  id="mod-rule-severity"
                  value={ruleSeverity}
                  onValueChange={val => setRuleSeverity(val as Exclude<Severity, 'pass'>)}
                  options={[
                    { value: 'low', label: isZh ? '低 (low)' : 'Low' },
                    { value: 'medium', label: isZh ? '中 (medium)' : 'Medium' },
                    { value: 'high', label: isZh ? '高 (high)' : 'High' },
                    { value: 'critical', label: isZh ? '严重 (critical)' : 'Critical' },
                  ]}
                />
              </FormField>
            </>
          )}
        </ContentStack>
      </WorkbenchDrawer>

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={open => { if (!open) setConfirmAction(null); }}
        variant="destructive"
        title={
          confirmAction?.kind === 'reject'
            ? (isZh ? '确认拦截此消息？' : 'Reject this item?')
            : (isZh ? '确认移出白名单？' : 'Remove from whitelist?')
        }
        description={
          confirmAction?.kind === 'reject'
            ? `${isZh ? '将标记为驳回并尝试撤回原消息：' : 'Marks item rejected and attempts recall: '}${confirmAction.preview}`
            : confirmAction?.kind === 'whitelist-remove'
              ? `${isZh ? '移出后将恢复内容审核扫描：' : 'Moderation scanning will resume for: '}${confirmAction.targetId}`
              : undefined
        }
        confirmLabel={confirmAction?.kind === 'reject' ? (isZh ? '确认拦截' : 'Reject') : (isZh ? '确认移出' : 'Remove')}
        onConfirm={handleConfirmExecute}
      />
    </ContentStack>
  );
}
