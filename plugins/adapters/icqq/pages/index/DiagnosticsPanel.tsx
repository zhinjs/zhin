import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  KeyValueList,
  Section,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Timeline,
} from '@zhin.js/console-ui';
import { IconActivity, IconRefresh, IconShield, IconZap } from './icons.js';
import { formatDurationMs, formatTimestamp } from './rpc.js';
import type { IcqqOpsAccount, IcqqOpsEvent, QsignProbeItem } from './types.js';

export interface ProtocolQsignPanelProps {
  readonly accounts: readonly IcqqOpsAccount[];
  readonly probeByEndpoint: Readonly<Record<string, QsignProbeItem>>;
  readonly busyKey: string | null;
  readonly selectedEndpointId?: string;
  readonly onCheckAll: () => Promise<void>;
  readonly onCheckOne: (endpointId: string) => Promise<void>;
}

function accountStatusTone(account: IcqqOpsAccount): {
  readonly status: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral';
  readonly label: string;
} {
  if (account.online) return { status: 'ok', label: '在线' };
  if (account.pendingChallenge) return { status: 'warn', label: '待验证' };
  if (!account.desiredEnabled || account.transportState === 'stopped') return { status: 'neutral', label: '已停止' };
  if (account.startFailureMessage || account.recentEvents?.[0]?.kind === 'offline.kickoff') {
    return { status: 'danger', label: account.recentEvents?.[0]?.kind === 'offline.kickoff' ? '被踢/风控' : '异常' };
  }
  if (account.transportState === 'connecting' || account.transportState === 'reconnecting') {
    return { status: 'progress', label: account.transportState === 'reconnecting' ? '重连中' : '连接中' };
  }
  return { status: 'warn', label: '离线' };
}

export function ProtocolQsignPanel({
  accounts,
  probeByEndpoint,
  busyKey,
  selectedEndpointId,
  onCheckAll,
  onCheckOne,
}: ProtocolQsignPanelProps) {
  const checkingAll = busyKey === 'qsign:all';
  const safeAccounts: readonly IcqqOpsAccount[] = Array.isArray(accounts) ? accounts : [];

  return (
    <Section
      title="协议版本与 QSign 签名诊断"
      description="查看各账号协议栈参数，并对已配置的签名服务执行带 SSRF 防护与超时控制的健康探测。"
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={safeAccounts.length === 0 || checkingAll}
          aria-busy={checkingAll || undefined}
          onClick={() => { void onCheckAll(); }}
        >
          <IconZap />
          {checkingAll ? '正在探测…' : '全量测速 QSign'}
        </Button>
      }
    >
      {safeAccounts.length === 0 ? (
        <EmptyState
          icon={IconShield as never}
          title="暂无可诊断账号"
          description="请先添加 QQ 账号后再检查协议指纹与 QSign 签名节点连通性。"
        />
      ) : (
        <Card>
          <CardContent>
            <Table density="compact">
              <TableHeader>
                <TableRow>
                  <TableHead>账号</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>协议栈</TableHead>
                  <TableHead priority="secondary">签名节点</TableHead>
                  <TableHead>探测结论</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {safeAccounts.map((account) => {
                  const tone = accountStatusTone(account);
                  const probe = probeByEndpoint[account.endpointId];
                  const oneBusy = busyKey === `qsign:${account.endpointId}` || checkingAll;
                  const isFocused = selectedEndpointId === account.endpointId;
                  return (
                    <TableRow key={account.endpointId} data-selected={isFocused ? 'true' : undefined}>
                      <TableCell>
                        <ContentStack gap="tight">
                          <div className="zhin-icqq-pills">
                            <CodeText>{account.endpointId}</CodeText>
                            {isFocused && <Badge variant="info">当前</Badge>}
                          </div>
                          {account.nickname && <span className="zhin-icqq-muted-meta">{account.nickname}</span>}
                        </ContentStack>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={tone.status}>{tone.label}</StatusBadge>
                      </TableCell>
                      <TableCell>
                        <div className="zhin-icqq-pills">
                          <Badge variant="info">{account.protocol.platformLabel}</Badge>
                          <Badge variant="neutral">ver {account.protocol.ver}</Badge>
                          {account.protocol.qqnt && <Badge variant="success">QQNT</Badge>}
                          {account.protocol.ntLogin && <Badge variant="outline">NTLogin</Badge>}
                          <Badge variant="neutral">log:{account.protocol.logLevel}</Badge>
                        </div>
                      </TableCell>
                      <TableCell priority="secondary">
                        {account.protocol.signConfigured ? (
                          <CodeText>{account.protocol.signHost ?? '已配置（主机受保护）'}</CodeText>
                        ) : (
                          <span className="zhin-icqq-muted-meta">未配置</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {probe ? (
                          <ContentStack gap="tight">
                            <div className="zhin-icqq-pills">
                              <Badge variant={probe.reachable ? 'success' : probe.blocked ? 'warning' : 'destructive'}>
                                {probe.reachable
                                  ? `连通 HTTP ${probe.statusCode ?? '-'}`
                                  : probe.blocked
                                    ? 'SSRF 已拦截'
                                    : probe.timedOut
                                      ? '探测超时'
                                      : probe.configured
                                        ? '不可达'
                                        : '未配置'}
                              </Badge>
                              {probe.latencyMs !== undefined && (
                                <Badge variant="neutral">{probe.latencyMs} ms</Badge>
                              )}
                            </div>
                            <span className="zhin-icqq-muted-meta">
                              {probe.message} · {formatTimestamp(probe.checkedAt)}
                            </span>
                          </ContentStack>
                        ) : (
                          <span className="zhin-icqq-muted-meta">
                            {account.protocol.signConfigured ? '点击右侧「测速」执行实时探测' : '未设置 signApiAddr'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={oneBusy}
                          aria-busy={oneBusy || undefined}
                          onClick={() => { void onCheckOne(account.endpointId); }}
                        >
                          {oneBusy ? '测速中…' : '测速'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </Section>
  );
}

export interface RiskReconnectPanelProps {
  readonly accounts: readonly IcqqOpsAccount[];
  readonly canManage: boolean;
  readonly busyKey: string | null;
  readonly selectedEndpointId?: string;
  readonly onResetRelogin: (account: IcqqOpsAccount) => Promise<void>;
  readonly onClearSessionCache: (account: IcqqOpsAccount) => Promise<void>;
}

function eventTone(event: IcqqOpsEvent): 'neutral' | 'primary' | 'success' | 'warning' | 'danger' {
  if (event.kind === 'online') return 'success';
  if (event.kind === 'offline.kickoff' || event.kind === 'relogin.exhausted') return 'danger';
  if (event.level === 'warn' || event.kind === 'login.error') return 'warning';
  return 'primary';
}

function eventKindTitle(kind: string): string {
  switch (kind) {
    case 'online': return '会话上线';
    case 'offline': return '离线';
    case 'offline.network': return '网络中断';
    case 'offline.kickoff': return '踢线 / 风控告警';
    case 'login.error': return '登录异常';
    case 'relogin.scheduled': return '退避重连排程';
    case 'relogin.exhausted': return '退避重连耗尽';
    case 'relogin.reset': return '人工重置退避';
    case 'cache.cleared': return '清理缓存重登';
    default:
      if (kind.startsWith('login.')) return `登录验证 (${kind.slice('login.'.length)})`;
      return kind;
  }
}

export function RiskReconnectPanel({
  accounts,
  canManage,
  busyKey,
  selectedEndpointId,
  onResetRelogin,
  onClearSessionCache,
}: RiskReconnectPanelProps) {
  const [confirmAccount, setConfirmAccount] = useState<IcqqOpsAccount | null>(null);
  const safeAccounts: readonly IcqqOpsAccount[] = Array.isArray(accounts) ? accounts : [];
  const orderedAccounts = selectedEndpointId
    ? [...safeAccounts].sort((a, b) => (a.endpointId === selectedEndpointId ? -1 : b.endpointId === selectedEndpointId ? 1 : 0))
    : safeAccounts;

  return (
    <Section
      title="心跳、风控与退避重连运维"
      description="监控重连退避次数、近期踢线与登录错误时间线，并提供立即重置重连及清理设备指纹缓存重登能力。"
    >
      {orderedAccounts.length === 0 ? (
        <EmptyState
          icon={IconActivity as never}
          title="暂无运行中或已配置的账号"
          description="添加账号后，这里将汇总重连退避状态、心跳吞吐计数与踢线/风控记录。"
        />
      ) : (
        <ContentStack gap="stack">
          {orderedAccounts.map((account) => {
            const tone = accountStatusTone(account);
            const resetBusy = busyKey === `reset:${account.endpointId}`;
            const clearBusy = busyKey === `clear:${account.endpointId}`;
            const recentEvents: readonly IcqqOpsEvent[] = Array.isArray(account.recentEvents) ? account.recentEvents : [];
            const topEvents = recentEvents.slice(0, 5);
            const extraEvents = recentEvents.slice(5);

            return (
              <Card key={account.endpointId}>
                <CardHeader>
                  <div className="zhin-icqq-toolbar">
                    <CardTitle>
                      QQ {account.endpointId}
                      {account.nickname ? `（${account.nickname}）` : ''}
                    </CardTitle>
                    <div className="zhin-icqq-pills">
                      <StatusBadge status={tone.status}>{tone.label}</StatusBadge>
                      <Badge variant={account.reloginAttempts >= account.reloginMaxAttempts ? 'destructive' : account.reloginAttempts > 0 ? 'warning' : 'neutral'}>
                        退避计数 {account.reloginAttempts} / {account.reloginMaxAttempts}
                      </Badge>
                      {account.reloginPending && <Badge variant="info">等待下次重连</Badge>}
                      {account.reloginInFlight && <Badge variant="info">重连中</Badge>}
                    </div>
                  </div>
                </CardHeader>

                <CardContent>
                  <ContentStack gap="stack">
                    <KeyValueList
                      columns={3}
                      items={[
                        { label: '传输状态', value: account.transportState },
                        { label: '累计掉线次数', value: `${account.stat.lostTimes} 次` },
                        { label: '本次在线时长', value: formatDurationMs(account.stat.uptimeMs) },
                        {
                          label: '收发消息统计',
                          value: `收 ${account.stat.recvMsgCnt} · 发 ${account.stat.sentMsgCnt}`,
                          hint: `数据包 ${account.stat.recvPktCnt} / ${account.stat.sentPktCnt}`,
                        },
                        { label: '当前自动重试模式', value: account.protocol.autoReconnect ? '已启用退避重连' : '仅手动重连' },
                        { label: '会话目录', value: <CodeText>{account.dataDirDisplay}</CodeText> },
                      ]}
                    />

                    {account.startFailureMessage && (
                      <Badge variant="destructive">最近启动异常：{account.startFailureMessage}</Badge>
                    )}

                    {topEvents.length > 0 ? (
                      <ContentStack gap="tight">
                        <span className="zhin-icqq-switch-title">近期状态与风控事件</span>
                        <Timeline
                          items={topEvents.map((ev) => ({
                            id: ev.id,
                            title: eventKindTitle(ev.kind),
                            description: ev.message,
                            time: formatTimestamp(ev.timestamp),
                            tone: eventTone(ev),
                            badge: ev.code !== undefined ? <Badge variant="neutral">code {String(ev.code)}</Badge> : undefined,
                          }))}
                        />
                        {extraEvents.length > 0 && (
                          <Disclosure summary={`展开其余 ${extraEvents.length} 条历史事件`}>
                            <Timeline
                              items={extraEvents.map((ev) => ({
                                id: ev.id,
                                title: eventKindTitle(ev.kind),
                                description: ev.message,
                                time: formatTimestamp(ev.timestamp),
                                tone: eventTone(ev),
                                badge: ev.code !== undefined ? <Badge variant="neutral">code {String(ev.code)}</Badge> : undefined,
                              }))}
                            />
                          </Disclosure>
                        )}
                      </ContentStack>
                    ) : (
                      <p className="zhin-icqq-muted-meta">账号 {account.endpointId} 暂无异常记录。</p>
                    )}
                  </ContentStack>
                </CardContent>

                <CardFooter>
                  <div className="zhin-icqq-row-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={resetBusy || clearBusy}
                      aria-busy={resetBusy || undefined}
                      onClick={() => { void onResetRelogin(account); }}
                    >
                      <IconRefresh />
                      {resetBusy ? '正在重置重连…' : '重置退避并重连'}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={resetBusy || clearBusy}
                      aria-busy={clearBusy || undefined}
                      onClick={() => setConfirmAccount(account)}
                    >
                      清理设备/Token 缓存重登
                    </Button>
                    {!canManage && (
                      <span className="zhin-icqq-muted-meta">当前为只读模式</span>
                    )}
                  </div>
                </CardFooter>
              </Card>
            );
          })}
        </ContentStack>
      )}

      <ConfirmDialog
        open={confirmAccount !== null}
        onOpenChange={(open) => { if (!open) setConfirmAccount(null); }}
        variant="destructive"
        title={confirmAccount ? `确认清理 QQ ${confirmAccount.endpointId} 的设备与 Token 缓存？` : '确认清理缓存？'}
        description="将删除该账号目录中的 device.json 与所有 *_token 缓存文件并重启登录，需要重新扫码或完成风控验证。此操作不可撤销。"
        confirmText={confirmAccount?.endpointId}
        confirmLabel="确认清理并重登"
        onConfirm={async () => {
          if (!confirmAccount) return;
          await onClearSessionCache(confirmAccount);
        }}
      />
    </Section>
  );
}
