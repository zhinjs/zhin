import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AGENT_COLLABORATION_RPC,
  type ConsoleEngagementDetail,
  type ConsoleEngagementSummary,
  type ConsoleVenueDefinition,
} from '@zhin.js/console';
import { apiFetch, consoleRpc } from '../console-utils/remoteApi.js';
import { boardEntryView, engagementSummaryView, recordsOf, venueLabel } from './engagementView.js';

export function useEngagements(limit = 50) {
  const [engagements, setEngagements] = useState<readonly ConsoleEngagementSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await consoleRpc<{ engagements?: readonly ConsoleEngagementSummary[] }>(
        AGENT_COLLABORATION_RPC.ENGAGEMENTS_LIST,
        { limit },
      );
      if (!mountedRef.current || seq !== seqRef.current) return;
      setEngagements(result?.engagements ?? []);
    } catch {
      if (!mountedRef.current || seq !== seqRef.current) return;
      try {
        const res = await apiFetch(`/api/agent/engagements?limit=${encodeURIComponent(String(limit))}`);
        const body = await res.json() as {
          success?: boolean;
          error?: string;
          data?: { engagements?: readonly ConsoleEngagementSummary[] };
        };
        if (!mountedRef.current || seq !== seqRef.current) return;
        if (!res.ok || !body.success) throw new Error(body.error ?? `HTTP ${res.status}`);
        setEngagements(body.data?.engagements ?? []);
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setEngagements([]);
      }
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [limit]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { engagements, loading, error, reload };
}

export function useEngagementDetail(engagementId: string | null) {
  const [detail, setDetail] = useState<ConsoleEngagementDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  const reload = useCallback(async (targetId?: string | null) => {
    const seq = ++seqRef.current;
    const id = (targetId ?? engagementId ?? '').trim();
    if (!id) {
      setDetail(null);
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await consoleRpc<ConsoleEngagementDetail>(
        AGENT_COLLABORATION_RPC.ENGAGEMENTS_GET,
        { engagementId: id },
      );
      if (!mountedRef.current || seq !== seqRef.current) return;
      setDetail(result);
    } catch {
      if (!mountedRef.current || seq !== seqRef.current) return;
      try {
        const res = await apiFetch(`/api/agent/engagements/${encodeURIComponent(id)}`);
        const body = await res.json() as {
          success?: boolean;
          error?: string;
          data?: ConsoleEngagementDetail;
        };
        if (!mountedRef.current || seq !== seqRef.current) return;
        if (!res.ok || !body.success || !body.data) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        setDetail(body.data);
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setDetail(null);
      }
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [engagementId]);

  useEffect(() => {
    void reload(engagementId);
  }, [engagementId, reload]);

  return { detail, loading, error, reload };
}

export function useVenues() {
  const [venues, setVenues] = useState<readonly ConsoleVenueDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await consoleRpc<{ venues?: readonly ConsoleVenueDefinition[] }>(
        AGENT_COLLABORATION_RPC.VENUES_LIST,
        {},
      );
      if (!mountedRef.current || seq !== seqRef.current) return;
      setVenues(result?.venues ?? []);
    } catch {
      if (!mountedRef.current || seq !== seqRef.current) return;
      try {
        const res = await apiFetch('/api/agent/venues');
        const body = await res.json() as {
          success?: boolean;
          error?: string;
          data?: { venues?: readonly ConsoleVenueDefinition[] };
        };
        if (!mountedRef.current || seq !== seqRef.current) return;
        if (!res.ok || !body.success) throw new Error(body.error ?? `HTTP ${res.status}`);
        setVenues(body.data?.venues ?? []);
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setVenues([]);
      }
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { venues, loading, error, reload };
}

export default function WorkroomRunsPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'graph' | 'board' | 'events'>('graph');
  const { engagements: rawEngagements, loading: listLoading, error: listError, reload: reloadList } = useEngagements(50);
  const { detail, loading: detailLoading, error: detailError } = useEngagementDetail(selectedId);
  const { venues } = useVenues();
  const engagements = rawEngagements.map(engagementSummaryView);
  const summary = engagementSummaryView(detail?.summary);
  const events = recordsOf(detail?.events);
  const board = recordsOf(detail?.board).map(boardEntryView);

  const error = listError || detailError;
  const loading = listLoading || detailLoading;

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-foreground/[0.07] pb-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Agent Collaboration Harness
          </span>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Engagement 协作图谱</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            查看多 Agent 协作会话（Engagement）的 Actor 跳转链路、预算消耗、共享黑板（Board）与 Venue 房间声明（ADR 0048）。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="console-glass-pill rounded-full px-3.5 py-1.5 text-xs font-medium text-foreground transition-opacity hover:opacity-85 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            disabled={loading}
            onClick={() => void reloadList()}
          >
            {loading ? '刷新中…' : '刷新列表'}
          </button>
          <span className="console-glass-pill rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground">
            只读事实投影
          </span>
        </div>
      </header>

      {venues.length > 0 ? (
        <section className="console-glass-card space-y-3 rounded-[20px] p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              已声明 Venues
            </h2>
            <span className="console-glass-pill rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              共 {venues.length} 个
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {venues.map((venue) => (
              <div key={venue.key} className="console-glass-pill inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs">
                <span className="font-mono font-semibold text-foreground">{venue.key}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {venue.channel.endpoint.adapter}:{venue.channel.endpoint.id}/{venue.channel.kind}:{venue.channel.id}
                </span>
                <span className="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                  {venue.floor ?? 'open'}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {error ? (
        <div role="alert" className="console-glass-card rounded-[20px] border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(16rem,0.85fr)_minmax(0,1.5fr)]">
        <section className="console-glass-card overflow-hidden rounded-[20px]">
          <div className="flex items-center justify-between border-b border-foreground/[0.07] bg-background/55 px-4 py-3 backdrop-blur-md">
            <h2 className="text-sm font-semibold tracking-tight">Engagements</h2>
            <span className="console-glass-pill rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              共 {engagements.length} 条
            </span>
          </div>
          {engagements.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">暂无协作记录</p>
          ) : (
            <ul className="divide-y divide-foreground/[0.06] text-sm">
              {engagements.map((item) => (
                <li key={item.engagementId}>
                  <button
                    type="button"
                    className={`w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                      selectedId === item.engagementId
                        ? 'bg-primary/[0.07]'
                        : 'hover:bg-foreground/[0.03] dark:hover:bg-white/[0.03]'
                    }`}
                    onClick={() => setSelectedId(item.engagementId)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs font-medium">{item.engagementId}</span>
                      <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone(item.status)}`}>
                        {item.status}
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs tabular-nums text-muted-foreground">
                      {item.venue ? `venue: ${item.venue} · ` : ''}
                      {count(item.hops)} hops · {count(item.turns)} turns · {count(item.tokensUsed)} tokens · {duration(item.wallClockMs)}
                    </div>
                    {item.participants.length > 0 ? (
                      <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                        participants: {item.participants.join(', ')}
                      </div>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="console-glass-card space-y-4 overflow-hidden rounded-[20px] p-5">
          <div className="flex items-center justify-between border-b border-foreground/[0.07] pb-3">
            <h2 className="text-sm font-semibold tracking-tight">Engagement 协作详情</h2>
            {detail ? (
              <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusTone(summary.status)}`}>
                {summary.status}
              </span>
            ) : null}
          </div>
          {!detail ? (
            <p className="py-8 text-center text-sm text-muted-foreground">选择左侧 Engagement 查看 Actor 拓扑、预算与共享黑板</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-foreground/[0.07] bg-background/45 p-3.5 text-sm">
                <div>
                  <code className="font-mono text-xs font-semibold">{summary.engagementId}</code>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {summary.venue ? `Venue: ${summary.venue} · ` : 'DM / Ephemeral · '}
                    参与方: {summary.participants.join(', ') || '—'}
                    {summary.stopReason ? ` · 终止原因: ${summary.stopReason}` : ''}
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-2 overflow-hidden rounded-2xl border border-foreground/[0.07] bg-background/40 text-sm sm:grid-cols-4">
                <div className="p-3">
                  <dt className="text-xs text-muted-foreground">Hops</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">{count(summary.hops)}</dd>
                </div>
                <div className="border-l border-foreground/[0.07] p-3">
                  <dt className="text-xs text-muted-foreground">Turns</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">{count(summary.turns)}</dd>
                </div>
                <div className="border-t border-foreground/[0.07] p-3 sm:border-l sm:border-t-0">
                  <dt className="text-xs text-muted-foreground">Tokens</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">{count(summary.tokensUsed)}</dd>
                </div>
                <div className="border-l border-t border-foreground/[0.07] p-3 sm:border-t-0">
                  <dt className="text-xs text-muted-foreground">Wall clock</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">{duration(summary.wallClockMs)}</dd>
                </div>
              </dl>

              <div className="console-glass-pill flex w-full gap-1 rounded-full p-1" role="tablist" aria-label="Engagement 详情视图">
                {(['graph', 'board', 'events'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === tab}
                    className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
                      detailTab === tab
                        ? 'bg-foreground text-background shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                    onClick={() => setDetailTab(tab)}
                  >
                    {tab === 'graph'
                      ? '协作链路'
                      : tab === 'board'
                        ? `共享黑板 (${board.length})`
                        : `事件流 (${events.length})`}
                  </button>
                ))}
              </div>

              {detailTab === 'graph' && (
                <div className="overflow-hidden rounded-2xl border border-foreground/[0.07] bg-background/40">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-foreground/[0.07] bg-background/55 backdrop-blur-md">
                      <tr>
                        <th className="px-3.5 py-2.5 font-medium text-muted-foreground">#</th>
                        <th className="px-3.5 py-2.5 font-medium text-muted-foreground">事件类型</th>
                        <th className="px-3.5 py-2.5 font-medium text-muted-foreground">详情</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-foreground/[0.06] font-mono">
                      {events.map((event, idx) => (
                        <tr key={idx} className="transition-colors hover:bg-foreground/[0.03] dark:hover:bg-white/[0.03]">
                          <td className="px-3.5 py-2.5 tabular-nums text-muted-foreground">{idx + 1}</td>
                          <td className="whitespace-nowrap px-3.5 py-2.5 font-semibold text-foreground">{String(event.kind ?? event.type ?? 'event')}</td>
                          <td className="px-3.5 py-2.5 text-muted-foreground">{formatCollaborationEvent(event)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'board' && (
                <ul className="space-y-2.5 text-sm">
                  {board.length === 0 ? (
                    <li className="py-8 text-center text-muted-foreground">黑板暂无键值</li>
                  ) : (
                    board.map((entry) => (
                      <li key={entry.key} className="space-y-2 rounded-2xl border border-foreground/[0.07] bg-background/45 p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <code className="font-mono text-xs font-semibold">{entry.key}</code>
                          <span className="console-glass-pill rounded-full px-2.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                            v{entry.version} · {formatActorRef(entry.author)}
                          </span>
                        </div>
                        <pre className="overflow-auto rounded-xl border border-foreground/[0.06] bg-background/60 p-2.5 font-mono text-xs">
                          {typeof entry.value === 'string' ? entry.value : JSON.stringify(entry.value, null, 2)}
                        </pre>
                      </li>
                    ))
                  )}
                </ul>
              )}

              {detailTab === 'events' && (
                <pre className="max-h-96 overflow-auto rounded-2xl border border-foreground/[0.07] bg-background/50 p-4 font-mono text-xs">
                  {JSON.stringify(events, null, 2)}
                </pre>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

const count = (value: number | undefined): string => value === undefined ? '—' : String(value);
const duration = (ms: number | undefined): string => ms === undefined ? '—' : `${ms}ms`;

function formatActorRef(actor: unknown): string {
  if (typeof actor === 'string' && actor) return actor;
  if (!actor || typeof actor !== 'object') return 'unknown';
  const rec = actor as Record<string, unknown>;
  if (rec.kind === 'agent') return `agent:${String(rec.name ?? '')}`;
  if (rec.kind === 'external') return `external:${String(rec.peer ?? '')}`;
  if (rec.kind === 'human') return `human:${String(rec.principalId ?? '')}`;
  return JSON.stringify(rec);
}

function formatCollaborationEvent(event: Record<string, unknown>): string {
  switch (event.kind) {
    case 'engagement.started':
      return `initiator=${formatActorRef(event.initiator)}${venueLabel(event.venue) ? ` venue=${venueLabel(event.venue)}` : ''}`;
    case 'mail.sent': {
      const env = (event.envelope ?? {}) as Record<string, unknown>;
      return `${formatActorRef(env.from)} -> ${formatActorRef(env.to)} [${String(env.kind ?? 'mail')}]`;
    }
    case 'mail.delivered':
      return `${String(event.messageId ?? '')} -> ${formatActorRef(event.recipient)} (${String(event.outcome ?? '')})`;
    case 'board.updated': {
      const entry = (event.entry ?? {}) as Record<string, unknown>;
      return `${String(entry.key ?? '')} (v${String(entry.version ?? 1)}) by ${formatActorRef(entry.updatedBy)}`;
    }
    case 'floor.granted':
      return `${venueLabel(event.venue) ?? ''}: speaker=${formatActorRef(event.speaker)}`;
    case 'budget.recorded':
      return `hops=${String(event.hops ?? 0)} turns=${String(event.turns ?? 0)} tokens=${String(event.tokensUsed ?? 0)}`;
    case 'engagement.stopped':
      return `status=${String(event.status ?? '')}${event.reason ? ` reason=${String(event.reason)}` : ''}`;
    default:
      // Journal events (`{ type, data, … }`): the type has its own column.
      return JSON.stringify(event.data ?? event);
  }
}

function statusTone(status: string): string {
  if (/completed|accepted|approved|passed/u.test(status)) {
    return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  if (/failed|lost|rejected|expired|blocked|escalated/u.test(status)) {
    return 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300';
  }
  if (/pending|waiting|paused|cancelled/u.test(status)) {
    return 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  }
  return 'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300';
}
