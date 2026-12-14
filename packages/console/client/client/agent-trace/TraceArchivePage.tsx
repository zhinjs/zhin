import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../console-utils/remoteApi.js';
import { buildWaterfall, formatTime, toQueryTime, type TraceDetail } from './traceView.js';
import WorkroomRunsPage from '../workroom/WorkroomRunsPage.js';

type SessionRow = { session_key: string; turns: number; last_started_at: number; last_status: string; total_tokens: number };
type TurnRow = { turn_id: string; started_at: number; duration_ms?: number; model_calls: number; tool_calls: number; total_tokens: number; termination: { status: string; code?: string } };

async function getJson<T>(path: string): Promise<T> {
  const res = await apiFetch(path);
  const body = await res.json() as { success?: boolean; error?: string; data?: T };
  if (!res.ok || !body.success) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body.data as T;
}

const statusBadgeClass = (status: string) =>
  status === 'completed'
    ? 'inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300'
    : status === 'running'
      ? 'inline-flex items-center rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300'
      : 'inline-flex items-center rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300';

/** Persisted Agent turn traces & multi-agent Engagement Collaboration Graph (#728 / ADR 0048). */
export default function TraceArchivePage() {
  const initialTurn = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('turn') ?? '' : '';
  const [viewMode, setViewMode] = useState<'turns' | 'engagements'>('turns');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [session, setSession] = useState('');
  const [turns, setTurns] = useState<TurnRow[]>([]);
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [error, setError] = useState('');

  const window = useMemo(() => {
    const params = new URLSearchParams();
    const s = toQueryTime(since);
    const u = toQueryTime(until);
    if (s) params.set('since', s);
    if (u) params.set('until', u);
    return params;
  }, [since, until]);

  const mountedRef = useRef(true);
  const sessionsSeqRef = useRef(0);
  const turnsSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionsSeqRef.current += 1;
      turnsSeqRef.current += 1;
      detailSeqRef.current += 1;
    };
  }, []);

  const loadSessions = useCallback(async () => {
    const seq = ++sessionsSeqRef.current;
    setError('');
    try {
      const rows = await getJson<SessionRow[]>(`/api/agent/trace-archive/sessions?${window}`);
      if (!mountedRef.current || seq !== sessionsSeqRef.current) return;
      setSessions(rows);
    } catch (err) {
      if (!mountedRef.current || seq !== sessionsSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [window]);

  const openSession = useCallback(async (key: string) => {
    const seq = ++turnsSeqRef.current;
    detailSeqRef.current += 1;
    setSession(key);
    setDetail(null);
    setError('');
    try {
      const params = new URLSearchParams(window);
      params.set('sessionKey', key);
      const rows = await getJson<TurnRow[]>(`/api/agent/trace-archive/turns?${params}`);
      if (!mountedRef.current || seq !== turnsSeqRef.current) return;
      setTurns(rows);
    } catch (err) {
      if (!mountedRef.current || seq !== turnsSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [window]);

  const openTurn = useCallback(async (turnId: string) => {
    const seq = ++detailSeqRef.current;
    setError('');
    try {
      const next = await getJson<TraceDetail>(`/api/agent/trace-archive/turn?turnId=${encodeURIComponent(turnId)}`);
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      setDetail(next);
    } catch (err) {
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void loadSessions(); }, [loadSessions]);
  useEffect(() => { if (initialTurn) void openTurn(initialTurn); }, [initialTurn, openTurn]);

  const bars = useMemo(() => (detail ? buildWaterfall(detail) : []), [detail]);

  const modeSwitcher = (
    <div
      className="console-glass-pill inline-flex items-center gap-1 rounded-full p-1 text-xs"
      role="tablist"
      aria-label="Trace 视图模式"
    >
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'turns'}
        className={`rounded-full px-3 py-1.5 font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
          viewMode === 'turns'
            ? 'bg-foreground text-background shadow-sm'
            : 'text-muted-foreground hover:text-foreground'
        }`}
        onClick={() => setViewMode('turns')}
      >
        单回合轨迹 (Turns)
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'engagements'}
        className={`rounded-full px-3 py-1.5 font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
          viewMode === 'engagements'
            ? 'bg-foreground text-background shadow-sm'
            : 'text-muted-foreground hover:text-foreground'
        }`}
        onClick={() => setViewMode('engagements')}
      >
        多 Agent 协作图谱 (Engagements)
      </button>
    </div>
  );

  if (viewMode === 'engagements') {
    return (
      <div className="space-y-3">
        <div className="mx-auto flex max-w-7xl justify-end px-4 pt-4 md:px-6">
          {modeSwitcher}
        </div>
        <WorkroomRunsPage />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-foreground/[0.07] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agent Trace</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            已落盘的回合记录与多 Agent 协作图谱：会话 → 回合 → 详情。命令行同样可用{' '}
            <code className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-xs">zhin trace --sessions</code> 或{' '}
            <code className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-xs">zhin trace --engagements</code>。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          {modeSwitcher}
          <div className="console-glass-pill flex flex-wrap items-center gap-2 rounded-full px-3 py-1.5 text-xs">
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span>起</span>
              <input
                type="datetime-local"
                className="rounded-full border border-foreground/[0.1] bg-background/60 px-2.5 py-1 text-xs text-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                value={since}
                onChange={(e) => setSince(e.target.value)}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span>止</span>
              <input
                type="datetime-local"
                className="rounded-full border border-foreground/[0.1] bg-background/60 px-2.5 py-1 text-xs text-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              onClick={() => void loadSessions()}
            >
              刷新
            </button>
          </div>
        </div>
      </header>
      {error && (
        <div role="alert" className="console-glass-card rounded-[20px] border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="console-glass-card overflow-hidden rounded-[20px]">
          <div className="flex items-center justify-between border-b border-foreground/[0.07] bg-background/55 px-4 py-3 backdrop-blur-md">
            <h2 className="text-sm font-semibold tracking-tight">会话</h2>
            <span className="console-glass-pill rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              共 {sessions.length} 条
            </span>
          </div>
          <ul className="divide-y divide-foreground/[0.06] text-sm">
            {sessions.map((s) => (
              <li key={s.session_key}>
                <button
                  type="button"
                  className={`w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                    s.session_key === session
                      ? 'bg-primary/[0.07]'
                      : 'hover:bg-foreground/[0.03] dark:hover:bg-white/[0.03]'
                  }`}
                  onClick={() => void openSession(s.session_key)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs font-medium">{s.session_key}</span>
                    <span className={statusBadgeClass(s.last_status)}>{s.last_status}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
                    <span>{s.turns} 回合</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatTime(s.last_started_at)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{s.total_tokens} tokens</span>
                  </div>
                </button>
              </li>
            ))}
            {sessions.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">没有记录</li>
            )}
          </ul>
        </section>
        <section className="console-glass-card overflow-hidden rounded-[20px]">
          <div className="flex items-center justify-between border-b border-foreground/[0.07] bg-background/55 px-4 py-3 backdrop-blur-md">
            <h2 className="text-sm font-semibold tracking-tight">回合</h2>
            {session ? (
              <span className="console-glass-pill rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                共 {turns.length} 条
              </span>
            ) : null}
          </div>
          <ul className="divide-y divide-foreground/[0.06] text-sm">
            {turns.map((t) => (
              <li key={t.turn_id}>
                <button
                  type="button"
                  className={`w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                    detail?.turn_id === t.turn_id
                      ? 'bg-primary/[0.07]'
                      : 'hover:bg-foreground/[0.03] dark:hover:bg-white/[0.03]'
                  }`}
                  onClick={() => void openTurn(t.turn_id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs font-medium">{t.turn_id}</span>
                    <span className={statusBadgeClass(t.termination.status)}>
                      {t.termination.status}{t.termination.code ? ` (${t.termination.code})` : ''}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
                    <span>{formatTime(t.started_at)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.duration_ms ?? '—'}ms</span>
                    <span aria-hidden="true">·</span>
                    <span>模型 {t.model_calls}</span>
                    <span aria-hidden="true">·</span>
                    <span>工具 {t.tool_calls}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.total_tokens} tokens</span>
                  </div>
                </button>
              </li>
            ))}
            {session && turns.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">没有回合</li>
            )}
            {!session && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">选择左侧会话查看回合记录</li>
            )}
          </ul>
        </section>
      </div>
      {detail && (
        <section className="console-glass-card space-y-4 overflow-hidden rounded-[20px] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/[0.07] pb-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-mono text-sm font-semibold">{detail.turn_id}</h2>
              <span className={statusBadgeClass(detail.termination.status)}>
                {[detail.termination.status, detail.termination.code, detail.termination.reason].filter(Boolean).join(' ')}
              </span>
            </div>
            <button
              type="button"
              className="console-glass-pill rounded-full px-3.5 py-1.5 text-xs font-medium text-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              onClick={() => setShowRaw((v) => !v)}
            >
              {showRaw ? '隐藏原始记录' : '原始记录'}
            </button>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
            <span className="font-mono text-foreground/80">{detail.session_key}</span>
            <span aria-hidden="true">·</span>
            <span>{detail.principal ? `${detail.principal.display_name ?? detail.principal.subject_id}（${detail.principal.trust_level ?? detail.principal.roles.join(',')}）` : '—'}</span>
            <span aria-hidden="true">·</span>
            <span>{formatTime(detail.started_at)}</span>
            <span aria-hidden="true">·</span>
            <span>{detail.duration_ms ?? '—'}ms</span>
          </p>
          <div className="space-y-1.5" aria-label="waterfall">
            {bars.map((bar) => (
              <div key={bar.key} className="flex items-center gap-3 text-xs" title={bar.title}>
                <span className="w-40 shrink-0 truncate font-mono text-foreground/85">{bar.label}</span>
                <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.06]">
                  <div
                    className={`absolute h-2.5 rounded-full bg-gradient-to-r ${
                      bar.failed
                        ? 'from-rose-400 to-rose-500'
                        : bar.kind === 'model'
                          ? 'from-sky-400 to-indigo-500'
                          : 'from-emerald-400 to-teal-500'
                    }`}
                    style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="overflow-hidden rounded-2xl border border-foreground/[0.07] bg-background/40">
            <ol className="max-h-72 divide-y divide-foreground/[0.05] overflow-auto font-mono text-xs tabular-nums">
              {detail.timeline.map((entry, index) => (
                <li key={index} className="px-3.5 py-2 hover:bg-foreground/[0.025]">
                  <span className="text-muted-foreground">+{entry.at_ms}ms</span>{' '}
                  <span className="font-semibold text-foreground">{entry.kind}</span>{' '}
                  <span className="text-foreground/80">{entry.detail}</span>
                </li>
              ))}
            </ol>
          </div>
          {showRaw && (
            <pre className="max-h-96 overflow-auto rounded-2xl border border-foreground/[0.07] bg-background/50 p-4 font-mono text-xs">
              {JSON.stringify(detail, null, 2)}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}
