import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  ContentStack,
  FormField,
  Grid,
  Input,
  SearchableSelectField,
  SelectField,
  WorkbenchDrawer,
} from '@zhin.js/console-ui';
import { pickText } from './i18n.js';
import { callConsoleRpc, callPluginRpc, describeConsoleError } from './rpc.js';
import type {
  GithubEventType,
  GithubSubscriptionSummary,
  RemoteEndpointListItem,
  RemoteInboxConversationItem,
  WorkbenchLocale,
} from './types.js';

const ALL_EVENTS: ReadonlyArray<{ value: GithubEventType; zh: string; en: string }> = [
  { value: 'push', zh: 'Push 代码推送', en: 'Push commits' },
  { value: 'pull_request', zh: 'Pull Request 变更', en: 'Pull Requests' },
  { value: 'issue', zh: 'Issue 议题动态', en: 'Issues' },
  { value: 'star', zh: 'Star 标星通知', en: 'Repo Stars' },
  { value: 'fork', zh: 'Fork 派生通知', en: 'Repo Forks' },
  { value: 'unstar', zh: 'Unstar 取消标星', en: 'Unstars' },
];

export interface SubscriptionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: WorkbenchLocale;
  pluginId: string;
  authorizedRepos: readonly string[];
  defaultRepo?: string;
  initialSubscription?: GithubSubscriptionSummary | null;
  onSaved: (message: string) => Promise<void> | void;
}

export function SubscriptionDialog({
  open,
  onOpenChange,
  locale,
  pluginId,
  authorizedRepos,
  defaultRepo,
  initialSubscription,
  onSaved,
}: SubscriptionDialogProps) {
  const [repo, setRepo] = useState('');
  const [events, setEvents] = useState<GithubEventType[]>(['push', 'issue', 'pull_request']);
  const [adapter, setAdapter] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [targetType, setTargetType] = useState('group');
  const [targetId, setTargetId] = useState('');
  const [remoteEndpoints, setRemoteEndpoints] = useState<RemoteEndpointListItem[]>([]);
  const [recentConversations, setRecentConversations] = useState<RemoteInboxConversationItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeAuthorizedRepos = useMemo(
    () => (Array.isArray(authorizedRepos) ? authorizedRepos : []),
    [authorizedRepos],
  );
  const initialDefaultsRef = useRef({
    defaultRepo,
    authorizedRepos: safeAuthorizedRepos,
    initialSubscription,
  });
  initialDefaultsRef.current = {
    defaultRepo,
    authorizedRepos: safeAuthorizedRepos,
    initialSubscription,
  };

  useEffect(() => {
    if (!open) return;
    const {
      defaultRepo: initDefaultRepo,
      authorizedRepos: initAuthorizedRepos,
      initialSubscription: initSub,
    } = initialDefaultsRef.current;

    if (initSub) {
      setRepo(initSub.repo ?? '');
      setEvents(
        Array.isArray(initSub.events) && initSub.events.length > 0
          ? [...initSub.events]
          : ['push', 'issue', 'pull_request'],
      );
      setAdapter(initSub.adapter ?? '');
      setEndpoint(initSub.endpoint ?? '');
      setTargetType(initSub.target_type || 'group');
      setTargetId(initSub.target_id ?? '');
    } else {
      setRepo(initDefaultRepo ?? initAuthorizedRepos[0] ?? '');
      setEvents(['push', 'issue', 'pull_request']);
      setAdapter('');
      setEndpoint('');
      setTargetType('group');
      setTargetId('');
    }
    setError(null);

    const controller = new AbortController();
    void Promise.all([
      callConsoleRpc<{ endpoints?: RemoteEndpointListItem[] } | RemoteEndpointListItem[]>(
        'endpoint.list',
        {},
        controller.signal,
      ).catch(() => []),
      callConsoleRpc<{
        messages?: RemoteInboxConversationItem[];
        conversations?: RemoteInboxConversationItem[];
      } | RemoteInboxConversationItem[]>(
        'inbox.recent',
        { limit: 30 },
        controller.signal,
      ).catch(() => []),
    ]).then(([epData, inboxData]) => {
      if (controller.signal.aborted) return;
      const eps = Array.isArray(epData) ? epData : (Array.isArray(epData?.endpoints) ? epData.endpoints : []);
      const convs = Array.isArray(inboxData)
        ? inboxData
        : Array.isArray(inboxData?.messages)
          ? inboxData.messages
          : Array.isArray(inboxData?.conversations)
            ? inboxData.conversations
            : [];
      setRemoteEndpoints(eps);
      setRecentConversations(convs);

      if (!initSub) {
        const firstNonGithub = eps.find((item) => (item.endpoint?.adapter ?? item.adapter) !== 'github') ?? eps[0];
        if (firstNonGithub) {
          setAdapter(firstNonGithub.endpoint?.adapter ?? firstNonGithub.adapter ?? '');
          setEndpoint(firstNonGithub.name ?? firstNonGithub.endpoint?.id ?? '');
        }
      }
    });

    return () => controller.abort();
  }, [open]);

  const endpointOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; adapter: string; endpoint: string }>();
    for (const item of remoteEndpoints) {
      const adp = item.endpoint?.adapter ?? item.adapter ?? '';
      const epId = item.name ?? item.endpoint?.id ?? '';
      if (!adp || !epId) continue;
      const val = `${adp}\u0000${epId}`;
      map.set(val, {
        value: val,
        label: `${adp} · ${epId}${item.connected ? '' : ` (${pickText(locale, '未连接', 'offline')})`}`,
        adapter: adp,
        endpoint: epId,
      });
    }
    return [...map.values()];
  }, [remoteEndpoints, locale]);

  const recentOptions = useMemo(() => {
    const options: Array<{ value: string; label: string; description?: string; conv: RemoteInboxConversationItem }> = [];
    const seen = new Set<string>();
    for (const item of recentConversations) {
      const adp = item.adapter ?? item.conversation?.endpoint?.adapter ?? '';
      const epId = item.endpointId ?? item.endpointKey ?? item.conversation?.endpoint?.id ?? '';
      const cid = item.conversation?.id ?? item.channel?.id ?? '';
      const kind = item.conversation?.kind ?? item.channel?.type ?? 'group';
      if (!adp || !epId || !cid) continue;
      const key = `${adp}\u0000${epId}\u0000${kind}\u0000${cid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const display = item.conversation?.name || item.channel?.name || item.sender?.name || cid;
      options.push({
        value: key,
        label: `[${adp}/${kind}] ${display}`,
        description: `${epId} → ${cid}`,
        conv: item,
      });
    }
    return options;
  }, [recentConversations]);

  const repoSelectOptions = useMemo(
    () => safeAuthorizedRepos.map((item) => ({ value: item, label: item })),
    [safeAuthorizedRepos],
  );

  const toggleEvent = (ev: GithubEventType, checked: boolean) => {
    setEvents((prev) => {
      if (checked) return prev.includes(ev) ? prev : [...prev, ev];
      return prev.filter((item) => item !== ev);
    });
  };

  const handlePickRecent = (encoded: string) => {
    const found = recentOptions.find((item) => item.value === encoded);
    if (!found) return;
    const { conv } = found;
    setAdapter(conv.adapter ?? conv.conversation?.endpoint?.adapter ?? '');
    setEndpoint(conv.endpointId ?? conv.endpointKey ?? conv.conversation?.endpoint?.id ?? '');
    setTargetType(conv.conversation?.kind ?? conv.channel?.type ?? 'group');
    setTargetId(conv.conversation?.id ?? conv.channel?.id ?? '');
  };

  const handleSubmit = async () => {
    const cleanRepo = repo.trim();
    const cleanAdapter = adapter.trim();
    const cleanEndpoint = endpoint.trim();
    const cleanTargetId = targetId.trim();
    const cleanTargetType = targetType.trim() || 'group';

    if (!cleanRepo) {
      setError(pickText(locale, '请填写要订阅的仓库（如 owner/repo）', 'Repository is required (owner/repo)'));
      return;
    }
    if (events.length === 0) {
      setError(pickText(locale, '请至少勾选一个需要推送的事件类型', 'Select at least one event type'));
      return;
    }
    if (!cleanAdapter || !cleanEndpoint || !cleanTargetId) {
      setError(pickText(locale, '请完整填写目标 Adapter、Endpoint 与会话 ID', 'Target adapter, endpoint, and conversation ID are required'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await callPluginRpc<{ updated?: boolean }>(pluginId, 'subscription-add', {
        repo: cleanRepo,
        events,
        adapter: cleanAdapter,
        endpoint: cleanEndpoint,
        target_type: cleanTargetType,
        target_id: cleanTargetId,
      });

      const editedTargetChanged =
        initialSubscription &&
        initialSubscription.id > 0 &&
        (initialSubscription.repo !== cleanRepo ||
          initialSubscription.adapter !== cleanAdapter ||
          initialSubscription.endpoint !== cleanEndpoint ||
          initialSubscription.target_id !== cleanTargetId);

      if (editedTargetChanged) {
        await callPluginRpc(pluginId, 'subscription-remove', { id: initialSubscription.id }).catch(() => undefined);
      }

      await onSaved(
        initialSubscription || result?.updated
          ? pickText(locale, `已更新仓库 ${cleanRepo} 的事件订阅`, `Updated subscription for ${cleanRepo}`)
          : pickText(locale, `已新增仓库 ${cleanRepo} 的跨群订阅`, `Added subscription for ${cleanRepo}`),
      );
      onOpenChange(false);
    } catch (err) {
      setError(describeConsoleError(err, locale, pickText(locale, '保存仓库订阅', 'Save subscription')));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedEndpointKey = adapter && endpoint ? `${adapter}\u0000${endpoint}` : '';
  const isEditing = Boolean(initialSubscription);

  const drawerFooter = (
    <ContentStack direction="row" gap="tight" justify="end" align="center">
      <Button type="button" variant="secondary" disabled={submitting} onClick={() => onOpenChange(false)}>
        {pickText(locale, '取消', 'Cancel')}
      </Button>
      <Button type="button" variant="primary" loading={submitting} onClick={() => void handleSubmit()}>
        {isEditing
          ? pickText(locale, '保存订阅更改', 'Update Subscription')
          : pickText(locale, '保存订阅规则', 'Save Subscription')}
      </Button>
    </ContentStack>
  );

  return (
    <WorkbenchDrawer
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={
        isEditing
          ? pickText(locale, `编辑仓库订阅：${initialSubscription?.repo ?? ''}`, `Edit Subscription: ${initialSubscription?.repo ?? ''}`)
          : pickText(locale, '新增跨群仓库事件订阅', 'Add Repository Subscription')
      }
      description={pickText(
        locale,
        '把指定 GitHub 仓库的 Push / Issue / PR / Star 等事件路由到目标 IM 群聊或私聊会话（写入 github_subscriptions）。',
        'Route repository events into an IM group, channel, or DM session (stored in github_subscriptions).',
      )}
      footer={drawerFooter}
    >
      <ContentStack gap="stack">
        <FormField
          label={pickText(locale, 'GitHub 仓库 (owner/repo)', 'Repository (owner/repo)')}
          required
          htmlFor="gh-sub-repo"
        >
          <ContentStack gap="tight">
            {repoSelectOptions.length > 0 ? (
              <SearchableSelectField
                options={repoSelectOptions}
                value={safeAuthorizedRepos.includes(repo) ? repo : ''}
                searchPlaceholder={pickText(locale, '从已授权仓库搜索选择…', 'Search authorized repos…')}
                emptyText={pickText(locale, '没有匹配的授权仓库，可在下方手动输入', 'No matching repo; enter manually below')}
                onValueChange={(val) => setRepo(val)}
              />
            ) : null}
            <Input
              id="gh-sub-repo"
              value={repo}
              disabled={submitting}
              placeholder="zhinjs/zhin"
              onChange={(e) => setRepo(e.target.value)}
            />
          </ContentStack>
        </FormField>

        <FormField
          label={pickText(locale, '订阅事件类型', 'Subscribed Events')}
          required
          hint={
            <ContentStack direction="row" gap="tight">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEvents(ALL_EVENTS.map((item) => item.value))}
              >
                {pickText(locale, '全选事件', 'Select All')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEvents(['push', 'issue', 'pull_request'])}
              >
                {pickText(locale, '恢复常用', 'Reset Default')}
              </Button>
            </ContentStack>
          }
        >
          <Grid min="11rem">
            {ALL_EVENTS.map((item) => {
              const checked = events.includes(item.value);
              const checkboxId = `gh-sub-ev-${item.value}`;
              return (
                <label key={item.value} htmlFor={checkboxId} className="flex min-h-touch items-center gap-2 cursor-pointer">
                  <Checkbox
                    id={checkboxId}
                    checked={checked}
                    disabled={submitting}
                    onCheckedChange={(val) => toggleEvent(item.value, val === true)}
                  />
                  <span className="text-body">{pickText(locale, item.zh, item.en)}</span>
                </label>
              );
            })}
          </Grid>
        </FormField>

        {recentOptions.length > 0 ? (
          <FormField
            label={pickText(locale, '快速填充最近活跃会话（可选）', 'Quick-Fill from Recent Sessions (Optional)')}
            hint={pickText(locale, '从运行时最近交互过的会话一键填入目标参数', 'Pick a recent conversation to auto-fill')}
          >
            <SearchableSelectField
              options={recentOptions.map((item) => ({
                value: item.value,
                label: item.label,
                description: item.description,
              }))}
              value=""
              searchPlaceholder={pickText(locale, '搜索群号、会话名或适配器…', 'Search conversation…')}
              onValueChange={handlePickRecent}
            />
          </FormField>
        ) : null}

        {endpointOptions.length > 0 ? (
          <FormField
            label={pickText(locale, '目标在线 Endpoint 预设', 'Target Online Endpoint Preset')}
          >
            <SelectField
              options={endpointOptions.map((item) => ({ value: item.value, label: item.label }))}
              value={endpointOptions.some((o) => o.value === selectedEndpointKey) ? selectedEndpointKey : ''}
              onValueChange={(val) => {
                const chosen = endpointOptions.find((item) => item.value === val);
                if (chosen) {
                  setAdapter(chosen.adapter);
                  setEndpoint(chosen.endpoint);
                }
              }}
            />
          </FormField>
        ) : null}

        <Grid min="11rem">
          <FormField
            label={pickText(locale, '目标平台 (adapter)', 'Adapter')}
            required
            htmlFor="gh-sub-adapter"
          >
            <Input
              id="gh-sub-adapter"
              value={adapter}
              disabled={submitting}
              placeholder="icqq / qq / sandbox"
              onChange={(e) => setAdapter(e.target.value)}
            />
          </FormField>

          <FormField
            label={pickText(locale, '机器人实例 (endpoint)', 'Endpoint ID')}
            required
            htmlFor="gh-sub-endpoint"
          >
            <Input
              id="gh-sub-endpoint"
              value={endpoint}
              disabled={submitting}
              placeholder="bot-1"
              onChange={(e) => setEndpoint(e.target.value)}
            />
          </FormField>

          <FormField
            label={pickText(locale, '会话类型', 'Target Type')}
            required
          >
            <SelectField
              value={targetType}
              disabled={submitting}
              options={[
                { value: 'group', label: pickText(locale, '群聊 (group)', 'Group') },
                { value: 'channel', label: pickText(locale, '频道 (channel)', 'Channel') },
                { value: 'private', label: pickText(locale, '私聊 (private)', 'Private') },
              ]}
              onValueChange={setTargetType}
            />
          </FormField>

          <FormField
            label={pickText(locale, '目标会话 ID (target_id)', 'Target Session ID')}
            required
            htmlFor="gh-sub-target-id"
          >
            <Input
              id="gh-sub-target-id"
              value={targetId}
              disabled={submitting}
              placeholder="123456789"
              onChange={(e) => setTargetId(e.target.value)}
            />
          </FormField>
        </Grid>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </ContentStack>
    </WorkbenchDrawer>
  );
}
