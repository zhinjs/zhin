import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CodeText,
  ContentStack,
  EmptyState,
  Grid,
  Input,
  RecordCard,
  Section,
  SelectField,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@zhin.js/console-ui';
import { IconMessage, IconShield, IconUsers } from './icons.js';
import { navigateSpa } from './rpc.js';
import type { IcqqAssetAccount, IcqqAssetGroup } from './types.js';

export interface AssetsPanelProps {
  readonly accounts: readonly IcqqAssetAccount[];
  readonly totalFriends: number;
  readonly totalGroups: number;
  readonly selectedEndpointId?: string;
}

interface FlatGroupRow {
  readonly account: IcqqAssetAccount;
  readonly group: IcqqAssetGroup;
}

function roleBadge(role: IcqqAssetGroup['role']) {
  if (role === 'owner') return <Badge variant="warning">群主</Badge>;
  if (role === 'admin') return <Badge variant="info">管理员</Badge>;
  return <Badge variant="neutral">成员</Badge>;
}

export function AssetsPanel({ accounts, totalFriends, totalGroups, selectedEndpointId }: AssetsPanelProps) {
  const safeAccounts: readonly IcqqAssetAccount[] = Array.isArray(accounts) ? accounts : [];
  const [viewMode, setViewMode] = useState<'groups' | 'accounts'>('groups');
  const [accountFilter, setAccountFilter] = useState<string>(selectedEndpointId || 'all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [query, setQuery] = useState<string>('');

  useEffect(() => {
    if (!selectedEndpointId) return;
    if (safeAccounts.some((acc) => acc.endpointId === selectedEndpointId)) {
      setAccountFilter(selectedEndpointId);
    }
  }, [selectedEndpointId, safeAccounts]);

  const accountOptions = useMemo(
    () => [
      { value: 'all', label: `全部账号 (${safeAccounts.length})` },
      ...safeAccounts.map((account) => ({
        value: account.endpointId,
        label: account.nickname ? `${account.endpointId} (${account.nickname})` : account.endpointId,
      })),
    ],
    [safeAccounts],
  );

  const roleOptions = useMemo(
    () => [
      { value: 'all', label: '全部群角色' },
      { value: 'owner', label: '仅群主' },
      { value: 'admin', label: '仅管理员' },
      { value: 'member', label: '普通成员' },
    ],
    [],
  );

  const scopedAccounts = useMemo(
    () => (accountFilter === 'all' ? safeAccounts : safeAccounts.filter((acc) => acc.endpointId === accountFilter)),
    [safeAccounts, accountFilter],
  );

  const filteredRows = useMemo<FlatGroupRow[]>(() => {
    const q = query.trim().toLowerCase();
    const rows: FlatGroupRow[] = [];
    for (const account of scopedAccounts) {
      for (const group of account.groups ?? []) {
        if (roleFilter !== 'all' && group.role !== roleFilter) continue;
        if (
          q
          && !group.groupId.toLowerCase().includes(q)
          && !group.groupName.toLowerCase().includes(q)
          && !account.endpointId.toLowerCase().includes(q)
        ) {
          continue;
        }
        rows.push({ account, group });
      }
    }
    return rows;
  }, [scopedAccounts, roleFilter, query]);

  const scopedFriendCount = useMemo(
    () => (accountFilter === 'all' ? totalFriends : scopedAccounts.reduce((acc, item) => acc + (item.friendCount ?? 0), 0)),
    [accountFilter, scopedAccounts, totalFriends],
  );

  const scopedGroupCount = useMemo(
    () => (accountFilter === 'all' ? totalGroups : scopedAccounts.reduce((acc, item) => acc + (item.groupCount ?? 0), 0)),
    [accountFilter, scopedAccounts, totalGroups],
  );

  return (
    <ContentStack gap="section">
      <Section
        title="群聊与好友资产"
        description={`当前范围共 ${scopedGroupCount} 个群聊与 ${scopedFriendCount} 位好友，可一键进入群会话、群管或加群/好友审批。`}
        actions={
          <div className="zhin-icqq-row-actions">
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'groups' ? 'outline' : 'soft'}
              aria-pressed={viewMode === 'groups'}
              onClick={() => setViewMode('groups')}
            >
              群聊目录 ({filteredRows.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'accounts' ? 'outline' : 'soft'}
              aria-pressed={viewMode === 'accounts'}
              onClick={() => setViewMode('accounts')}
            >
              好友与会话入口 ({scopedAccounts.length})
            </Button>
          </div>
        }
      >
        <ContentStack gap="stack">
          <div className="zhin-icqq-toolbar">
            <div className="zhin-icqq-filter-group">
              {viewMode === 'groups' && (
                <div className="zhin-icqq-search-box">
                  <Input
                    aria-label="搜索群号或群名称"
                    value={query}
                    placeholder="搜索群名称或群号…"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              )}
              <div className="zhin-icqq-select-box">
                <SelectField
                  aria-label="按账号筛选资产"
                  options={accountOptions}
                  value={accountFilter}
                  onValueChange={setAccountFilter}
                />
              </div>
              {viewMode === 'groups' && (
                <div className="zhin-icqq-select-box">
                  <SelectField
                    aria-label="按群角色筛选"
                    options={roleOptions}
                    value={roleFilter}
                    onValueChange={setRoleFilter}
                  />
                </div>
              )}
            </div>
            <div className="zhin-icqq-pills">
              <Badge variant="neutral">群聊 {filteredRows.length}</Badge>
              <Badge variant="info">好友 {scopedFriendCount}</Badge>
            </div>
          </div>

          {viewMode === 'accounts' ? (
            scopedAccounts.length === 0 ? (
              <EmptyState
                icon={IconUsers as never}
                title="暂无可查看的好友资产"
                description="添加并上线 QQ 账号后，将自动汇总好友规模与私聊审批直达入口。"
              />
            ) : (
              <Grid min="18rem">
                {scopedAccounts.map((account) => (
                  <RecordCard
                    key={account.endpointId}
                    title={
                      <div className="zhin-icqq-pills">
                        <CodeText>{account.endpointId}</CodeText>
                        {account.nickname && <span>{account.nickname}</span>}
                        <StatusBadge status={account.online ? 'ok' : 'neutral'}>
                          {account.online ? '在线' : '离线'}
                        </StatusBadge>
                      </div>
                    }
                    fields={[
                      { key: 'friends', label: '好友数', value: account.online ? `${account.friendCount} 位` : '离线待同步' },
                      { key: 'groups', label: '已加群', value: account.online ? `${account.groupCount} 个` : '离线待同步' },
                    ]}
                    actions={
                      <div className="zhin-icqq-row-actions">
                        <Button asChild variant="outline" size="sm">
                          <a
                            className="console-touch"
                            href={account.chatUrl}
                            onClick={(e) => { e.preventDefault(); navigateSpa(account.chatUrl); }}
                          >
                            <IconMessage />
                            进入聊天
                          </a>
                        </Button>
                        <Button asChild variant="soft" size="sm">
                          <a
                            className="console-touch"
                            href={account.approvalUrl}
                            onClick={(e) => { e.preventDefault(); navigateSpa(account.approvalUrl); }}
                          >
                            <IconShield />
                            入站审批
                          </a>
                        </Button>
                      </div>
                    }
                  />
                ))}
              </Grid>
            )
          ) : filteredRows.length === 0 ? (
            <EmptyState
              icon={IconUsers as never}
              title={scopedGroupCount === 0 ? '当前范围暂无在线群聊' : '没有符合筛选条件的群聊'}
              description={
                scopedGroupCount === 0
                  ? '账号上线后将自动同步已加入群聊、成员数与 Bot 权限角色。'
                  : '请清空搜索词或切换账号/角色过滤条件。'
              }
            />
          ) : (
            <Card>
              <CardContent>
                <Table density="compact">
                  <TableHeader>
                    <TableRow>
                      <TableHead>群聊</TableHead>
                      <TableHead priority="secondary">所属账号</TableHead>
                      <TableHead>Bot 角色</TableHead>
                      <TableHead numeric>成员数</TableHead>
                      <TableHead priority="secondary">禁言状态</TableHead>
                      <TableHead>快捷入口</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRows.map(({ account, group }) => (
                      <TableRow key={`${account.endpointId}:${group.groupId}`}>
                        <TableCell>
                          <ContentStack gap="tight">
                            <span>{group.groupName}</span>
                            <CodeText>{group.groupId}</CodeText>
                          </ContentStack>
                        </TableCell>
                        <TableCell priority="secondary">
                          <CodeText>{account.endpointId}</CodeText>
                        </TableCell>
                        <TableCell>{roleBadge(group.role)}</TableCell>
                        <TableCell numeric>
                          {group.maxMemberCount > 0
                            ? `${group.memberCount} / ${group.maxMemberCount}`
                            : `${group.memberCount}`}
                        </TableCell>
                        <TableCell priority="secondary">
                          {group.meMuted ? (
                            <Badge variant="destructive">Bot 被禁言</Badge>
                          ) : group.wholeMute ? (
                            <Badge variant="warning">全员禁言</Badge>
                          ) : (
                            <Badge variant="success">正常</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="zhin-icqq-row-actions">
                            <Button asChild variant="outline" size="sm">
                              <a
                                className="console-touch"
                                href={group.chatUrl}
                                onClick={(e) => { e.preventDefault(); navigateSpa(group.chatUrl); }}
                              >
                                群聊
                              </a>
                            </Button>
                            <Button asChild variant="ghost" size="sm">
                              <a
                                className="console-touch"
                                href={group.manageUrl}
                                onClick={(e) => { e.preventDefault(); navigateSpa(group.manageUrl); }}
                              >
                                群管
                              </a>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </ContentStack>
      </Section>
    </ContentStack>
  );
}
