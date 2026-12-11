import { useMemo, useState } from 'react';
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

export function AssetsPanel({ accounts, totalFriends, totalGroups }: AssetsPanelProps) {
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [query, setQuery] = useState<string>('');

  const accountOptions = useMemo(
    () => [
      { value: 'all', label: `全部账号 (${accounts.length})` },
      ...accounts.map((account) => ({
        value: account.endpointId,
        label: account.nickname ? `${account.endpointId} (${account.nickname})` : account.endpointId,
      })),
    ],
    [accounts],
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

  const filteredRows = useMemo<FlatGroupRow[]>(() => {
    const q = query.trim().toLowerCase();
    const rows: FlatGroupRow[] = [];
    for (const account of accounts) {
      if (accountFilter !== 'all' && account.endpointId !== accountFilter) continue;
      for (const group of account.groups) {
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
  }, [accounts, accountFilter, roleFilter, query]);

  return (
    <ContentStack gap="section">
      <Section
        title="账号资产与入站审批直达"
        description={`已汇总 ${accounts.length} 个账号共 ${totalFriends} 位好友与 ${totalGroups} 个群聊；点击可直达对应账号的会话与加群/好友审批箱。`}
      >
        {accounts.length === 0 ? (
          <EmptyState
            icon={IconUsers as never}
            title="暂无可统计的 ICQQ 账号"
            description="请先添加并登录 ICQQ 账号，在线后将自动同步好友与群成员角色统计。"
          />
        ) : (
          <Grid min="18rem">
            {accounts.map((account) => (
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
        )}
      </Section>

      <Section
        title="群聊目录与角色分布"
        description="支持按账号、群号、群名称及 Bot 群内权限筛选。"
      >
        <ContentStack gap="stack">
          <div className="zhin-icqq-toolbar">
            <div className="zhin-icqq-filter-group">
              <div className="zhin-icqq-search-box">
                <Input
                  aria-label="搜索群号或群名称"
                  value={query}
                  placeholder="搜索群名称或群号…"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="zhin-icqq-select-box">
                <SelectField
                  aria-label="按账号筛选群列表"
                  options={accountOptions}
                  value={accountFilter}
                  onValueChange={setAccountFilter}
                />
              </div>
              <div className="zhin-icqq-select-box">
                <SelectField
                  aria-label="按群角色筛选"
                  options={roleOptions}
                  value={roleFilter}
                  onValueChange={setRoleFilter}
                />
              </div>
            </div>
            <Badge variant="neutral">显示 {filteredRows.length} 个群</Badge>
          </div>

          {filteredRows.length === 0 ? (
            <EmptyState
              icon={IconUsers as never}
              title={totalGroups === 0 ? '当前暂无在线群聊资产' : '没有符合筛选条件的群'}
              description={
                totalGroups === 0
                  ? '当账号成功上线后，SDK 会同步群列表、成员规模与机器人群内角色。'
                  : '尝试清空搜索关键词或切换筛选范围。'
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
