import React, { useCallback, useMemo, useState } from 'react';
import {
  Check,
  FlaskConical,
  Inbox,
  Layers,
  Plus,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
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
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  LoadingBlock,
  RefreshControl,
  Segmented,
  SelectField,
  Separator,
  StatCard,
  StatGrid,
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
  usePageChrome,
  useToast,
  type KeyValueItem,
} from '@zhin.js/console-ui';
import type {
  ModerationCheckTextResult,
  ModerationConsoleStatus,
} from '../../src/console.js';
import type { ModerationReviewRecord } from '../../src/engine.js';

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

function formatTime(iso?: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || '-';
  return date.toLocaleString();
}

function statusBadgeMeta(status: ModerationReviewRecord['status'] | undefined, isZh: boolean): {
  readonly label: string;
  readonly variant: 'warning' | 'destructive' | 'success' | 'neutral' | 'info';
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);

  const [whitelistDialogOpen, setWhitelistDialogOpen] = useState(false);
  const [wlType, setWlType] = useState<'user' | 'conversation'>('user');
  const [wlTargetId, setWlTargetId] = useState('');
  const [wlSubmitting, setWlSubmitting] = useState(false);
  const [wlError, setWlError] = useState<Error | null>(null);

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
    setWlSubmitting(true);
    setWlError(null);
    try {
      const res = await pluginRpc<{ status: ModerationConsoleStatus }>(pluginId, 'whitelist-add', {
        targetType: wlType,
        targetId: trimmed,
      });
      mutate(res.status);
      setWhitelistDialogOpen(false);
      setWlTargetId('');
      setWlError(null);
      toast(isZh ? '白名单已更新' : 'Added to whitelist');
    } catch (caught) {
      setWlError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setWlSubmitting(false);
    }
  }, [pluginId, wlType, wlTargetId, mutate, toast, isZh]);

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
    title: isZh ? '内容审核工作台' : 'Content Moderation',
    description: isZh
      ? '待审核消息复核队列、动态白名单豁免管理与多源违规策略配置'
      : 'Pending message review queue, dynamic whitelist, and moderation rule configuration',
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
  const filteredQueue = allQueue.filter(item => {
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
  const pendingReviewsCount = data.pendingReviewsCount ?? 0;
  const whitelistCount = data.whitelistCount ?? combinedWhitelist.length;
  const providersCount = data.providersCount ?? providers.length;
  const sensitivity = data.sensitivity ?? '-';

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

  return (
    <ContentStack>
      {!hasShell ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RefreshControl {...refreshProps} />
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '操作提示' : 'Request failed')}
          onRetry={() => void refresh()}
        />
      ) : null}

      <StatGrid label={isZh ? '审核统计概览' : 'Moderation Metrics'}>
        <StatCard
          icon={Inbox}
          label={isZh ? '待人工复核' : 'Pending Reviews'}
          value={pendingReviewsCount}
          unit={isZh ? '条' : 'items'}
          tone={pendingReviewsCount > 0 ? 'warning' : undefined}
          sub={
            isZh
              ? `队列记录共 ${allQueue.length} 条 · 已通过 ${stats.approved}`
              : `${allQueue.length} logged · ${stats.approved} approved`
          }
        />

        <StatCard
          icon={ShieldBan}
          label={isZh ? '累计拦截 / 驳回' : 'Blocked / Rejected'}
          value={stats.blocked + stats.rejected}
          unit={isZh ? '次' : 'hits'}
          tone={stats.blocked + stats.rejected > 0 ? 'danger' : undefined}
          sub={
            isZh
              ? `已扫描 ${stats.scanned} · 标记 ${stats.flagged}`
              : `Scanned ${stats.scanned} · Flagged ${stats.flagged}`
          }
        />

        <StatCard
          icon={UserCheck}
          label={isZh ? '免检白名单' : 'Whitelist Entries'}
          value={whitelistCount}
          unit={isZh ? '项' : 'entries'}
          sub={
            isZh
              ? `${whitelistUsers.length} 用户 · ${whitelistConvs.length} 群/会话`
              : `${whitelistUsers.length} users · ${whitelistConvs.length} conversations`
          }
        />

        <StatCard
          icon={Layers}
          label={isZh ? '审核源引擎' : 'Providers'}
          value={providersCount}
          badge={
            <StatusBadge status={data.enabled ? 'ok' : 'neutral'}>
              {data.enabled ? (isZh ? '运行中' : 'Active') : (isZh ? '已停用' : 'Disabled')}
            </StatusBadge>
          }
          sub={`${isZh ? '灵敏度' : 'Sensitivity'}: ${sensitivity}`}
        />
      </StatGrid>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="queue">
            <span>{isZh ? '待审队列' : 'Review Queue'}</span>
            <Badge variant={pendingReviewsCount > 0 ? 'warning' : 'neutral'}>{allQueue.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="whitelist">
            <span>{isZh ? '白名单管理' : 'Whitelist'}</span>
            <Badge variant="neutral">{whitelistCount}</Badge>
          </TabsTrigger>
          <TabsTrigger value="rules">
            <span>{isZh ? '规则配置与试测' : 'Rules & Dry-run'}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="mt-3">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>{isZh ? '待审核与命中复核队列' : 'Review & Flagged Message Queue'}</CardTitle>
                  <CardDescription>
                    {isZh
                      ? '支持一键通过、驳回拦截（触发撤回/记录），或将发送者加入白名单'
                      : 'Approve, reject/recall flagged messages, or add senders to the whitelist'}
                  </CardDescription>
                </div>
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
            </CardHeader>
            <CardContent>
              {filteredQueue.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{isZh ? '消息内容' : 'Message'}</TableHead>
                      <TableHead>{isZh ? '发送者 / 群' : 'Sender / Group'}</TableHead>
                      <TableHead>{isZh ? '命中规则' : 'Rule'}</TableHead>
                      <TableHead>{isZh ? '状态' : 'Status'}</TableHead>
                      <TableHead>{isZh ? '时间' : 'Time'}</TableHead>
                      <TableHead>{isZh ? '处置' : 'Actions'}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredQueue.map(item => {
                      const badge = statusBadgeMeta(item.status, isZh);
                      const isLivePending = item.source === 'group-review' && item.status === 'pending';
                      const itemBusy = busyId === item.id;
                      const senderWhitelisted = Boolean(item.sender && whitelistUsers.some(w => w.id === item.sender));
                      return (
                        <TableRow key={item.id}>
                          <TableCell className="break-words">{item.message || '-'}</TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-1">
                              <CodeText>{item.sender || '-'}</CodeText>
                              <span className="text-xs text-muted-foreground">{item.group || '-'}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant={item.severity === 'critical' || item.severity === 'high' ? 'destructive' : 'warning'}>
                                {item.severity}
                              </Badge>
                              <span className="text-xs text-muted-foreground">{item.rule}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {formatTime(item.timestamp)}
                          </TableCell>
                          <TableCell>
                            {isLivePending ? (
                              <div className="flex flex-wrap items-center gap-1">
                                <Button
                                  size="sm"
                                  variant="soft"
                                  disabled={itemBusy}
                                  loading={itemBusy}
                                  onClick={() => void handleApprove(item.id, false)}
                                >
                                  <Check />
                                  {isZh ? '通过' : 'Approve'}
                                </Button>
                                <Button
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
                                >
                                  <X />
                                  {isZh ? '拦截' : 'Reject'}
                                </Button>
                                {item.sender ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={itemBusy}
                                    onClick={() => void handleApprove(item.id, true)}
                                  >
                                    <UserPlus />
                                    {isZh ? '加白' : 'Whitelist'}
                                  </Button>
                                ) : null}
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-xs text-muted-foreground">
                                  {item.source === 'rule-scan'
                                    ? (isZh ? '动作已执行' : 'Executed')
                                    : (isZh ? '已处置' : 'Resolved')}
                                </span>
                                {item.source === 'rule-scan' && item.sender && !senderWhitelisted ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={itemBusy}
                                    loading={itemBusy}
                                    onClick={() => void handleWhitelistSender(item.id, item.sender)}
                                  >
                                    <UserPlus />
                                    {isZh ? '加白' : 'Whitelist'}
                                  </Button>
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState
                  icon={ShieldCheck}
                  title={isZh ? '暂无匹配的审核记录' : 'No moderation items'}
                  description={
                    isZh
                      ? '入站或出站触发审核及群聊语义复核的条目将显示在此处，供管理员一键放行或拦截。'
                      : 'Inbound/outbound hits and group review items appear here for operator review.'
                  }
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="whitelist" className="mt-3">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>{isZh ? '免检白名单列表' : 'Whitelist Management'}</CardTitle>
                  <CardDescription>
                    {isZh
                      ? '白名单内的用户与群聊跳过入站内容扫描与群规语义复核'
                      : 'Whitelisted users and conversations bypass inbound scan and group review'}
                  </CardDescription>
                </div>
                <Button size="sm" variant="primary" onClick={() => { setWlError(null); setWhitelistDialogOpen(true); }}>
                  <Plus />
                  {isZh ? '新增白名单' : 'Add Entry'}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {combinedWhitelist.length > 0 ? (
                <Table>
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
                            size="sm"
                            variant="danger-text"
                            onClick={() =>
                              setConfirmAction({
                                kind: 'whitelist-remove',
                                targetType: entry.targetType,
                                targetId: entry.id,
                              })
                            }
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
                  description={isZh ? '可点击右上角「新增白名单」添加免检用户或群聊 ID。' : 'Add trusted users or conversation IDs to skip moderation.'}
                  action={
                    <Button size="sm" variant="primary" onClick={() => { setWlError(null); setWhitelistDialogOpen(true); }}>
                      <Plus />
                      {isZh ? '新增白名单' : 'Add Entry'}
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="rules" className="mt-3">
          <Grid min="24rem">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Tile tone={4} size="sm"><SlidersHorizontal /></Tile>
                  <div>
                    <CardTitle>{isZh ? '规则策略与审核源' : 'Moderation Rules & Providers'}</CardTitle>
                    <CardDescription>
                      {isZh ? '各严重度对应动作矩阵及当前已挂载词库/接口' : 'Severity-to-action matrix and active providers'}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ContentStack>
                  <KeyValueList items={rulesKv} columns={2} />
                  <Separator />
                  {severityRows.length > 0 ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{isZh ? '严重等级' : 'Severity'}</TableHead>
                          <TableHead>{isZh ? '处置动作链' : 'Actions'}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {severityRows.map(([severity, actions]) => (
                          <TableRow key={severity}>
                            <TableCell><CodeText>{severity}</CodeText></TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1">
                                {(Array.isArray(actions) ? actions : []).map(act => (
                                  <Badge key={act} variant="outline">{act}</Badge>
                                ))}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : null}

                  {providers.length > 0 ? (
                    <Table>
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
                <div className="flex items-center gap-2">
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
                <ContentStack>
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
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!sampleText.trim()}
                      loading={testingText}
                      onClick={() => void handleCheckText()}
                    >
                      <FlaskConical />
                      {isZh ? '执行试测' : 'Run Check'}
                    </Button>
                  </div>

                  {checkResult ? (
                    <Banner tone={checkResult.decision === 'allow' ? 'neutral' : 'danger'}>
                      <ContentStack>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            {checkResult.decisionI18n?.[isZh ? 'zh-CN' : 'en'] ?? checkResult.message}
                          </span>
                          <Badge variant={checkResult.passed ? 'success' : 'destructive'}>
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

      <Dialog
        open={whitelistDialogOpen}
        onOpenChange={(open) => {
          setWhitelistDialogOpen(open);
          if (!open) setWlError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isZh ? '新增免检白名单' : 'Add Whitelist Entry'}</DialogTitle>
            <DialogDescription>
              {isZh ? '添加后立即生效，免除入站扫描与群聊 AI 复核。' : 'Takes effect immediately for inbound moderation bypass.'}
            </DialogDescription>
          </DialogHeader>
          <ContentStack>
            {wlError ? <ErrorAlert error={wlError.message} /> : null}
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
          </ContentStack>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setWlError(null);
                setWhitelistDialogOpen(false);
              }}
            >
              {isZh ? '取消' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!wlTargetId.trim()}
              loading={wlSubmitting}
              onClick={() => void handleAddWhitelist()}
            >
              {isZh ? '确认添加' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
