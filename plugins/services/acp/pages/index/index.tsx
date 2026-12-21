import { useCallback, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderGit2,
  Play,
  Power,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { definePage } from '@zhin.js/console/plugin';
import {
  pluginRpc,
  resolveSyncPluginId,
  KIT_MESSAGES,
  useTranslations,
  type IntlTranslator,
  usePluginData,
} from '@zhin.js/client';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  ListGroup,
  ListRow,
  LoadingBlock,
  RefreshControl,
  Separator,
  StatCard,
  StatGrid,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  WorkbenchDrawer,
  useConfirm,
  usePageChrome,
  useToast,
} from '@zhin.js/ui';
import type {
  AcpConsoleAgentItem,
  AcpConsolePresetItem,
  AcpConsolePromptResult,
  AcpConsoleSessionItem,
  AcpConsoleSnapshot,
} from '../../src/console.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
import { acpWorkbenchStyles } from './styles.js';

export const meta = definePage({
  title: 'ACP 编程协作者',
  titleI18n: { en: 'ACP Collaborators' },
  icon: 'Terminal',
  order: 52,
  requiredPermissions: ['acp:read'],
  keywords: {
    'zh-CN': ['ACP', '编程协作者', 'Claude Code', 'Codex', 'Cursor', 'Antigravity', 'DeepSeek', 'Grok'],
    en: ['acp', 'coding', 'collaborator', 'claude', 'codex', 'cursor', 'antigravity', 'deepseek', 'grok'],
  },
});

type WorkbenchTab = 'workbench' | 'presets';
type PresetFilter = 'all' | 'ready' | 'missing';

function formatRelativeTime(
  timestamp: number,
  t: IntlTranslator,
): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return t('{0} 秒前', { 0: diffSec });
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('{0} 分钟前', { 0: diffMin });
  return t('{0} 小时前', { 0: Math.floor(diffMin / 60) });
}

export default function AcpWorkbenchPage() {
  const catalog = useMemo(() => ({
    'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN },
    en: { ...KIT_MESSAGES.en, ...localeEn },
  }), []);
  const t = useTranslations(undefined, catalog);
  const { toast } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();
  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'acp' : resolvedId;

  const {
    data,
    state,
    error,
    refreshing,
    lastSuccessAt,
    refresh,
  } = usePluginData<AcpConsoleSnapshot>('status');

  const [activeTab, setActiveTab] = useState<WorkbenchTab>('workbench');
  const [presetFilter, setPresetFilter] = useState<PresetFilter>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [guidePreset, setGuidePreset] = useState<AcpConsolePresetItem | null>(null);

  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchAgentId, setDispatchAgentId] = useState('');
  const [dispatchSessionRef, setDispatchSessionRef] = useState('');
  const [dispatchCwd, setDispatchCwd] = useState('');
  const [dispatchPrompt, setDispatchPrompt] = useState('');
  const [dispatchRunning, setDispatchRunning] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchResult, setDispatchResult] = useState<AcpConsolePromptResult | null>(null);

  const copyText = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t('已复制{0}', { 0: label }));
    } catch {
      toast(t('复制失败，请手动选中复制'));
    }
  }, [t, toast]);

  const openDispatchDrawer = useCallback((opts?: { agentId?: string; sessionRef?: string; cwd?: string }) => {
    setDispatchAgentId(opts?.agentId ?? data?.defaultAgent ?? data?.agents?.[0]?.id ?? '');
    setDispatchSessionRef(opts?.sessionRef ?? '');
    setDispatchCwd(opts?.cwd ?? '');
    setDispatchPrompt('');
    setDispatchError(null);
    setDispatchResult(null);
    setDispatchOpen(true);
  }, [data]);

  const handleCancelSession = useCallback(async (session: AcpConsoleSessionItem) => {
    setBusyAction(`cancel:${session.sessionId}`);
    try {
      await pluginRpc(pluginId, 'cancel-session', { sessionId: session.sessionId });
      toast(t('已中断 {0} 当前回合', { 0: session.ref }));
      await refresh();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusyAction(null);
    }
  }, [pluginId, refresh, t, toast]);

  const handleCloseSession = useCallback(async (session: AcpConsoleSessionItem) => {
    const ok = await confirm({
      title: t('确认关闭会话'),
      description: t('确定关闭会话 {0}（{1}）并终止其子进程？', { 0: session.ref, 1: session.agentDisplayName }),
      confirmLabel: t('关闭'),
      variant: 'destructive',
    });
    if (!ok) return;

    setBusyAction(`close:${session.sessionId}`);
    try {
      await pluginRpc(pluginId, 'close-session', { sessionId: session.sessionId });
      toast(t('已关闭会话 {0}', { 0: session.ref }));
      await refresh();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusyAction(null);
    }
  }, [confirm, pluginId, refresh, t, toast]);

  const handleCloseAll = useCallback(async () => {
    const count = data?.activeSessionCount ?? 0;
    const ok = await confirm({
      title: t('确认关闭全部会话'),
      description: t('确定终止全部 {0} 个活跃的 ACP 编程协作者会话及子进程？', { 0: count }),
      confirmLabel: t('全部关闭'),
      variant: 'destructive',
    });
    if (!ok) return;

    setBusyAction('closeAll');
    try {
      const res = await pluginRpc<{ closedCount?: number }>(pluginId, 'close-all', {});
      toast(t('已关闭 {0} 个活跃会话', { 0: res?.closedCount ?? count }));
      await refresh();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusyAction(null);
    }
  }, [confirm, data?.activeSessionCount, pluginId, refresh, t, toast]);

  const handleReapIdle = useCallback(async () => {
    setBusyAction('reapIdle');
    try {
      const res = await pluginRpc<{ reaped?: number }>(pluginId, 'reap-idle', {});
      const reaped = res?.reaped ?? 0;
      toast(reaped > 0 ? t('已回收 {0} 个空闲会话', { 0: reaped }) : t('没有需要回收的空闲会话'));
      await refresh();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusyAction(null);
    }
  }, [pluginId, refresh, t, toast]);

  const handleDispatchSubmit = useCallback(async () => {
    const prompt = dispatchPrompt.trim();
    if (!prompt) {
      setDispatchError(t('请输入任务描述'));
      return;
    }
    setDispatchRunning(true);
    setDispatchError(null);
    try {
      const res = await pluginRpc<AcpConsolePromptResult>(pluginId, 'send-prompt', {
        prompt,
        ...(dispatchSessionRef ? { sessionRef: dispatchSessionRef } : {}),
        ...(dispatchAgentId && !dispatchSessionRef ? { agentId: dispatchAgentId } : {}),
        ...(dispatchCwd.trim() ? { cwd: dispatchCwd.trim() } : {}),
      });
      setDispatchResult(res);
      setDispatchSessionRef(res.ref);
      toast(t('协作者 {0} 已完成回合', { 0: res.agentDisplayName }));
      await refresh();
    } catch (caught) {
      setDispatchError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setDispatchRunning(false);
    }
  }, [dispatchAgentId, dispatchCwd, dispatchPrompt, dispatchSessionRef, pluginId, refresh, t, toast]);

  const refreshProps = useMemo(() => ({
    onRefresh: refresh,
    updatedAt: lastSuccessAt,
    refreshing,
  }), [refresh, lastSuccessAt, refreshing]);

  const headerActions = useMemo(() => (
    <>
      {data && data.activeSessionCount > 0 ? (
        <Button
          type="button"
          variant="destructive-outline"
          size="sm"
          loading={busyAction === 'closeAll'}
          onClick={() => void handleCloseAll()}
        >
          <Power />
          {t('关闭全部')}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={!data?.enabled || !data?.configuredAgentCount}
        onClick={() => openDispatchDrawer()}
      >
        <Send />
        {t('派发任务')}
      </Button>
    </>
  ), [busyAction, data, handleCloseAll, openDispatchDrawer, t]);

  const hasShell = usePageChrome({
    title: t('ACP 编程协作者'),
    refresh: refreshProps,
    actions: headerActions,
  });

  const filteredPresets = useMemo(() => {
    const list = data?.presets ?? [];
    if (presetFilter === 'ready') return list.filter((p) => p.installed);
    if (presetFilter === 'missing') return list.filter((p) => !p.installed);
    return list;
  }, [data?.presets, presetFilter]);

  if (state === 'loading' && !data) {
    return <LoadingBlock label={t('正在检测本机 ACP 协作者与活跃会话...')} />;
  }

  if (error && !data) {
    return <ErrorAlert error={error.message} onRetry={() => void refresh()} />;
  }

  if (!data) {
    return <EmptyState title={t('ACP 协作者服务未就绪')} />;
  }

  const allowedRoots = Array.isArray(data.allowedRoots) ? data.allowedRoots : [];
  const presets = Array.isArray(data.presets) ? data.presets : [];
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const agents = Array.isArray(data.agents) ? data.agents : [];
  const enabled = data.enabled ?? true;
  const configuredAgentCount = data.configuredAgentCount ?? agents.length;
  const activeSessionCount = data.activeSessionCount ?? sessions.length;
  const maxSessions = data.maxSessions ?? 0;
  const readyPresetCount = data.readyPresetCount ?? presets.filter((p) => p.installed).length;
  const allowedRootsText = data.allowedRootsText ?? (allowedRoots.join(', ') || t('未配置'));
  const needsSetup = configuredAgentCount === 0 || allowedRoots.length === 0;

  return (
    <ContentStack gap="section">
      <style>{acpWorkbenchStyles}</style>

      {!hasShell ? (
        <div className="zhin-acp-fallback-bar">
          <RefreshControl {...refreshProps} />
          <div className="zhin-acp-actions">{headerActions}</div>
        </div>
      ) : null}

      {!enabled ? (
        <Banner tone="warn">{t('ACP 协作者服务已暂停（acp.enabled: false）')}</Banner>
      ) : needsSetup ? (
        <Banner
          tone="neutral"
          action={(
            <Button type="button" variant="secondary" size="sm" onClick={() => setActiveTab('presets')}>
              <Sparkles />
              {t('查看预设与安装引导')}
            </Button>
          )}
        >
          {t('尚未配置工作区白名单或协作者')}
        </Banner>
      ) : null}

      <StatGrid label={t('ACP 协作者概览')}>
        <StatCard
          icon={Terminal}
          label={t('已配置协作者')}
          value={configuredAgentCount}
          sub={data.defaultAgent ? t('默认：{0}', { 0: data.defaultAgent }) : undefined}
        />
        <StatCard
          icon={Play}
          label={t('活跃会话')}
          value={`${activeSessionCount} / ${maxSessions}`}
          sub={t('并发子进程配额')}
        />
        <StatCard
          icon={CheckCircle2}
          label={t('本机已就绪 CLI')}
          value={`${readyPresetCount} / ${presets.length}`}
          sub={t('已从 PATH 检测到')}
        />
        <StatCard
          icon={FolderGit2}
          label={t('工作区白名单')}
          value={allowedRoots.length}
          sub={allowedRoots[0] ?? t('未配置')}
        />
      </StatGrid>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as WorkbenchTab)}>
        <TabsList>
          <TabsTrigger value="workbench">
            <Terminal />
            {t('工作台（{0} 活跃）', { 0: activeSessionCount })}
          </TabsTrigger>
          <TabsTrigger value="presets">
            <Wrench />
            {t('主流预设与 CLI 引导（{0}/{1} 就绪）', { 0: readyPresetCount, 1: presets.length })}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workbench">
          <ContentStack gap="section">
            <Card>
              <CardHeader>
                <div className="zhin-acp-header-row">
                  <div>
                    <CardTitle>{t('活跃协作者会话')}</CardTitle>
                    <CardDescription>
                      {t('可直接在控制台中断运行中的回合、关闭子进程，或打开抽屉续聊追问。')}
                    </CardDescription>
                  </div>
                  {activeSessionCount > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      loading={busyAction === 'reapIdle'}
                      onClick={() => void handleReapIdle()}
                    >
                      {t('回收空闲')}
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                {sessions.length === 0 ? (
                  <EmptyState
                    title={t('当前没有运行中的编程协作者会话')}
                    description={t('在 IM 中发送 `acp <任务>`、让主聊天 AI 自动委派，或直接点击下方按钮在控制台测试派发。')}
                    action={configuredAgentCount > 0 ? (
                      <Button type="button" variant="primary" size="sm" onClick={() => openDispatchDrawer()}>
                        <Play />
                        {t('派发首条任务')}
                      </Button>
                    ) : (
                      <Button type="button" variant="secondary" size="sm" onClick={() => setActiveTab('presets')}>
                        {t('前往配置主流预设')}
                      </Button>
                    )}
                  />
                ) : (
                  <ListGroup>
                    {sessions.map((session: AcpConsoleSessionItem) => (
                      <ListRow
                        key={session.sessionId}
                        title={(
                          <span className="zhin-acp-inline">
                            <Badge variant="outline">{session.ref}</Badge>
                            <strong>{session.agentDisplayName}</strong>
                            <StatusBadge status={session.status === 'running' ? 'ok' : 'neutral'}>
                              {session.status === 'running' ? t('运行中') : t('空闲')}
                            </StatusBadge>
                          </span>
                        )}
                        description={(
                          <span className="zhin-acp-inline">
                            <CodeText>{session.cwd}</CodeText>
                            <span>PID {session.pid}</span>
                            <span>{formatRelativeTime(session.lastActiveAt, t)}</span>
                          </span>
                        )}
                        end={(
                          <div className="zhin-acp-actions">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => openDispatchDrawer({
                                agentId: session.agentId,
                                sessionRef: session.ref,
                                cwd: session.cwd,
                              })}
                            >
                              <Send />
                              {t('续聊')}
                            </Button>
                            {session.status === 'running' ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                loading={busyAction === `cancel:${session.sessionId}`}
                                onClick={() => void handleCancelSession(session)}
                              >
                                <Square />
                                {t('中断')}
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="danger-text"
                              size="sm"
                              loading={busyAction === `close:${session.sessionId}`}
                              onClick={() => void handleCloseSession(session)}
                            >
                              <Trash2 />
                              {t('关闭')}
                            </Button>
                          </div>
                        )}
                      />
                    ))}
                  </ListGroup>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t('已配置协作者')}</CardTitle>
                <CardDescription>
                  {t('允许的工作区根目录：{0}', { 0: allowedRootsText })}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {agents.length === 0 ? (
                  <EmptyState
                    title={t('尚未在配置中登记任何协作者')}
                    description={t('切换到「主流预设与 CLI 引导」复制配置片段到 zhin.config.yml 即可接入。')}
                  />
                ) : (
                  <Grid min="22rem" label={t('已配置协作者')}>
                    {agents.map((agent: AcpConsoleAgentItem) => {
                      const matchedPreset = presets.find((p) => p.id === agent.presetId || p.id === agent.id);
                      return (
                        <Card key={agent.id}>
                          <CardHeader>
                            <div className="zhin-acp-header-row">
                              <CardTitle>{agent.displayName}</CardTitle>
                              <StatusBadge status={agent.installed ? 'ok' : 'warning'}>
                                {agent.installed ? t('CLI 已就绪') : t('未安装 CLI')}
                              </StatusBadge>
                            </div>
                            <CardDescription>
                              <span className="zhin-acp-inline">
                                <Badge variant="outline">{agent.id}</Badge>
                                {agent.id === data.defaultAgent ? (
                                  <Badge variant="default">{t('默认')}</Badge>
                                ) : null}
                              </span>
                            </CardDescription>
                          </CardHeader>
                          <CardContent>
                            <ContentStack gap="tight">
                              <div className="zhin-acp-inline">
                                <Terminal size={14} />
                                <CodeText>{agent.command}</CodeText>
                              </div>
                              <div className="zhin-acp-inline">
                                <FolderGit2 size={14} />
                                <CodeText>{agent.defaultCwd || t('使用会话绑定目录')}</CodeText>
                              </div>
                            </ContentStack>
                          </CardContent>
                          <CardFooter>
                            <div className="zhin-acp-actions">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={!agent.installed || !enabled}
                                onClick={() => openDispatchDrawer({ agentId: agent.id, cwd: agent.defaultCwd })}
                              >
                                <Play />
                                {t('派发测试')}
                              </Button>
                              {!agent.installed && matchedPreset ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setGuidePreset(matchedPreset)}
                                >
                                  <Wrench />
                                  {t('安装引导')}
                                </Button>
                              ) : null}
                            </div>
                          </CardFooter>
                        </Card>
                      );
                    })}
                  </Grid>
                )}
              </CardContent>
            </Card>
          </ContentStack>
        </TabsContent>

        <TabsContent value="presets">
          <ContentStack gap="section">
            <div className="zhin-acp-filter-bar">
              <div className="zhin-acp-actions">
                <Button
                  type="button"
                  size="sm"
                  variant={presetFilter === 'all' ? 'primary' : 'outline'}
                  onClick={() => setPresetFilter('all')}
                >
                  {t('全部 ({0})', { 0: presets.length })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={presetFilter === 'ready' ? 'primary' : 'outline'}
                  onClick={() => setPresetFilter('ready')}
                >
                  {t('本机已就绪 ({0})', { 0: readyPresetCount })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={presetFilter === 'missing' ? 'primary' : 'outline'}
                  onClick={() => setPresetFilter('missing')}
                >
                  {t('待安装 ({0})', { 0: Math.max(0, presets.length - readyPresetCount) })}
                </Button>
              </div>
              <span className="zhin-acp-muted">
                {t('在 zhin.config.yml 中写 `preset: <id>` 即可一键接入，仍可按需覆盖 command/args。')}
              </span>
            </div>

            <Grid min="22rem" label={t('主流 IDE / CLI 预设')}>
              {filteredPresets.map((preset: AcpConsolePresetItem) => (
                <Card key={preset.id}>
                  <CardHeader>
                    <div className="zhin-acp-header-row">
                      <div className="zhin-acp-inline">
                        <CardTitle>{preset.displayName}</CardTitle>
                        <Badge variant="outline">{preset.vendor}</Badge>
                      </div>
                      <StatusBadge status={preset.installed ? 'ok' : 'neutral'}>
                        {preset.installed ? t('已安装') : t('未安装')}
                      </StatusBadge>
                    </div>
                    <CardDescription>{preset.notes}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      <div>
                        <CodeText>{preset.command}</CodeText>
                      </div>
                      <div className="zhin-acp-muted">{preset.authHint}</div>
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <div className="zhin-acp-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setGuidePreset(preset)}
                      >
                        <Wrench />
                        {t('安装与配置引导')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void copyText(preset.yamlSnippet, t('配置片段'))}
                      >
                        <Copy />
                        {t('复制 YAML')}
                      </Button>
                    </div>
                  </CardFooter>
                </Card>
              ))}
            </Grid>
          </ContentStack>
        </TabsContent>
      </Tabs>

      <WorkbenchDrawer
        open={guidePreset !== null}
        onOpenChange={(open) => {
          if (!open) setGuidePreset(null);
        }}
        title={guidePreset ? `${guidePreset.displayName} · ${t('安装与接入引导')}` : ''}
        description={guidePreset?.notes}
        footer={(
          <Button type="button" variant="outline" size="sm" onClick={() => setGuidePreset(null)}>
            {t('关闭')}
          </Button>
        )}
      >
        {guidePreset ? (
          <ContentStack gap="stack">
            <div className="zhin-acp-header-row">
              <span className="zhin-acp-label">{t('本机 CLI 检测')}</span>
              <StatusBadge status={guidePreset.installed ? 'ok' : 'warning'}>
                {guidePreset.installed ? t('已检测到可执行文件') : t('未在 PATH 中找到')}
              </StatusBadge>
            </div>
            {guidePreset.resolvedPath ? (
              <CodeText>{guidePreset.resolvedPath}</CodeText>
            ) : null}

            <Separator />

            <FormField
              label={t('1. 安装 CLI')}
              hint={guidePreset.authHint}
            >
              <div className="zhin-acp-header-row">
                <CodeText>{guidePreset.installCommand}</CodeText>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void copyText(guidePreset.installCommand, t('安装命令'))}
                >
                  <Copy />
                  {t('复制')}
                </Button>
              </div>
            </FormField>

            <FormField
              label={t('2. 添加到 zhin.config.yml')}
              hint={t('粘贴后重启实例即可生效；可根据实际路径调整 allowedRoots。')}
            >
              <ContentStack gap="tight">
                <pre className="zhin-acp-pre">
                  <code>{guidePreset.yamlSnippet}</code>
                </pre>
                <div className="zhin-acp-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void copyText(guidePreset.yamlSnippet, t('配置片段'))}
                  >
                    <Copy />
                    {t('复制配置片段')}
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <a href={guidePreset.docsUrl} target="_blank" rel="noreferrer">
                      <ExternalLink />
                      {t('官方文档')}
                    </a>
                  </Button>
                </div>
              </ContentStack>
            </FormField>
          </ContentStack>
        ) : null}
      </WorkbenchDrawer>

      <WorkbenchDrawer
        open={dispatchOpen}
        onOpenChange={(open) => {
          if (!dispatchRunning) setDispatchOpen(open);
        }}
        title={dispatchSessionRef ? t('向 {0} 续聊追问', { 0: dispatchSessionRef }) : t('向 ACP 协作者派发任务')}
        description={t('直接向本机 ACP 协作者发送一条测试或工程任务，输出自动脱敏。')}
        footer={(
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={dispatchRunning}
              onClick={() => setDispatchOpen(false)}
            >
              {t('关闭')}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={dispatchRunning}
              onClick={() => void handleDispatchSubmit()}
            >
              <Send />
              {t('发送执行')}
            </Button>
          </>
        )}
      >
        <ContentStack gap="stack">
          {dispatchError ? <ErrorAlert error={dispatchError} /> : null}

          {!dispatchSessionRef ? (
            <>
              <FormField label={t('目标协作者 ID')} htmlFor="acp-dispatch-agent">
                <Input
                  id="acp-dispatch-agent"
                  value={dispatchAgentId}
                  onChange={(e) => setDispatchAgentId(e.target.value)}
                  placeholder={data.defaultAgent || 'claude'}
                />
              </FormField>
              <FormField
                label={t('工作目录（可选）')}
                hint={t('支持绝对路径或 allowedRoots 下的子目录短名')}
                htmlFor="acp-dispatch-cwd"
              >
                <Input
                  id="acp-dispatch-cwd"
                  value={dispatchCwd}
                  onChange={(e) => setDispatchCwd(e.target.value)}
                  placeholder={allowedRoots[0] || '/path/to/repo'}
                />
              </FormField>
            </>
          ) : null}

          <FormField label={t('任务内容')} htmlFor="acp-dispatch-prompt">
            <Textarea
              id="acp-dispatch-prompt"
              rows={4}
              value={dispatchPrompt}
              onChange={(e) => setDispatchPrompt(e.target.value)}
              placeholder={t('例如：查看当前仓库 git status 并总结未提交改动')}
            />
          </FormField>

          {dispatchResult ? (
            <>
              <Separator />
              <ContentStack gap="tight">
                <div className="zhin-acp-inline">
                  <CheckCircle2 size={16} />
                  <strong>{`${dispatchResult.ref} · ${dispatchResult.agentDisplayName}`}</strong>
                  <Badge variant="outline">{dispatchResult.stopReason}</Badge>
                </div>
                {dispatchResult.toolCalls.length > 0 ? (
                  <div className="zhin-acp-tool-list" aria-label={t('执行过的工具')}>
                    {dispatchResult.toolCalls.map((tc, idx) => (
                      <Badge key={`${tc.title}-${idx}`} variant="outline">
                        {`${tc.title} (${tc.status})`}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                <pre className="zhin-acp-pre">{dispatchResult.reply}</pre>
              </ContentStack>
            </>
          ) : null}
        </ContentStack>
      </WorkbenchDrawer>

      {ConfirmDialog}
    </ContentStack>
  );
}
