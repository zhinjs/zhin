import { useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  StatusBadge,
  Switch,
  type ConsoleStatus,
} from '@zhin.js/console-ui';
import { cn } from '../console-utils/cn.js';

export interface AdapterWorkbenchAlert {
  readonly tone: 'warning' | 'destructive' | 'default' | 'success';
  readonly message: ReactNode;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly actionDisabled?: boolean;
}

export interface AdapterWorkbenchShellProps {
  /** Platform icon rendered in the slim 1-row topbar. */
  readonly icon?: ReactNode;
  /** Platform title (e.g. GitHub, Slack, ICQQ, QQ). */
  readonly title: ReactNode;
  /** Concise status count pill on the left (e.g. "1 在线 · 1 待处理"). */
  readonly statusSummary?: ReactNode;
  /** Primary CTA label on the right (default "+ 添加账号"). */
  readonly addLabel?: string;
  /** Handler for the primary "+ 添加账号" button. */
  readonly onAdd?: () => void;
  readonly addDisabled?: boolean;
  /** Optional lightweight secondary action rendered to the left of the primary button. */
  readonly secondaryAction?: ReactNode;
  /** Optional refresh handler — renders a lightweight icon button when secondaryAction is not provided. */
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  readonly refreshLabel?: string;
  /** Conditional 1-line alert strip: completely hidden when null or undefined. */
  readonly alert?: AdapterWorkbenchAlert | null;
  /** Optional transient feedback notice rendered below the alert strip. */
  readonly notice?: AdapterWorkbenchAlert | null;
  /** Whether there are zero accounts (renders emptyGuide instead of the 2-column grid). */
  readonly isEmpty?: boolean;
  /** Empty state slot when isEmpty is true. */
  readonly emptyGuide?: ReactNode;
  /** Account cards rendered inside the main 2-column grid. */
  readonly children?: ReactNode;
  /** Optional extra section rendered cleanly below the account grid. */
  readonly extraSlot?: ReactNode;
  /** Optional dialogs / drawers rendered alongside the shell. */
  readonly overlays?: ReactNode;
  readonly className?: string;
}

export type AdapterAccountCardState = 'online' | 'connecting' | 'verify' | 'error' | 'stopped';

export interface AdapterAccountMetric {
  readonly label: string;
  readonly value: string | number;
}

export interface AdapterAccountMenuItem {
  readonly key: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly variant?: 'default' | 'danger';
}

export interface AdapterAccountAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: 'primary' | 'secondary' | 'soft' | 'white' | 'outline' | 'ghost';
  readonly disabled?: boolean;
  readonly loading?: boolean;
}

export interface AdapterAccountCardProps {
  readonly name: string;
  readonly subtitle?: string;
  readonly avatarUrl?: string;
  readonly avatarFallback?: string;
  readonly state: AdapterAccountCardState;
  readonly statusLabel?: string;
  readonly enabled?: boolean;
  readonly toggleDisabled?: boolean;
  readonly toggleLabel?: string;
  readonly onToggleEnabled?: (nextEnabled: boolean) => void;
  readonly menuItems?: readonly AdapterAccountMenuItem[];
  readonly menuLabel?: string;
  readonly metrics?: readonly AdapterAccountMetric[];
  readonly healthySummary?: ReactNode;
  readonly errorMessage?: ReactNode;
  readonly verifyMessage?: ReactNode;
  readonly note?: ReactNode;
  readonly footerMeta?: ReactNode;
  readonly primaryAction?: AdapterAccountAction;
  readonly secondaryAction?: AdapterAccountAction;
  readonly selected?: boolean;
  readonly className?: string;
}

export interface AdapterEmptyGuideProps {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly actionDisabled?: boolean;
  readonly secondaryAction?: ReactNode;
  readonly extra?: ReactNode;
  readonly className?: string;
}

const STATE_TO_STATUS: Readonly<Record<AdapterAccountCardState, ConsoleStatus>> = {
  online: 'ok',
  connecting: 'progress',
  verify: 'warn',
  error: 'danger',
  stopped: 'neutral',
};

const STATE_DEFAULT_LABEL: Readonly<Record<AdapterAccountCardState, string>> = {
  online: '在线',
  connecting: '连接中',
  verify: '需验证',
  error: '连接失败',
  stopped: '已停用',
};

const STATE_DOT_CLASS: Readonly<Record<AdapterAccountCardState, string>> = {
  online: 'bg-ok',
  connecting: 'bg-primary',
  verify: 'bg-warn',
  error: 'bg-danger',
  stopped: 'bg-muted-foreground',
};

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function RefreshIcon({ spinning }: { readonly spinning?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? 'animate-spin' : undefined}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function MoreVerticalIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="5" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  );
}

function initialsOf(name: string, fallback?: string): string {
  const source = (fallback || name || '?').trim();
  if (!source) return '?';
  const chars = Array.from(source);
  return chars.slice(0, 2).join('').toUpperCase();
}

function renderAlertStrip(item: AdapterWorkbenchAlert, slot: string) {
  return (
    <Alert variant={item.tone} data-slot={slot} className="items-center justify-between gap-3">
      <div className="min-w-0 flex-1 text-sm leading-snug">{item.message}</div>
      {item.actionLabel && item.onAction ? (
        <Button
          type="button"
          variant="white"
          size="sm"
          disabled={item.actionDisabled}
          onClick={item.onAction}
        >
          {item.actionLabel}
        </Button>
      ) : null}
    </Alert>
  );
}

/**
 * Slim, unified workbench shell shared by all adapter console pages (ADR 0063):
 * 1-row topbar + conditional 1-line alert strip + 2-column account grid (or empty guide) + optional extra slot.
 */
export function AdapterWorkbenchShell({
  icon,
  title,
  statusSummary,
  addLabel = '添加账号',
  onAdd,
  addDisabled,
  secondaryAction,
  onRefresh,
  refreshing,
  refreshLabel = '刷新',
  alert,
  notice,
  isEmpty,
  emptyGuide,
  children,
  extraSlot,
  overlays,
  className,
}: AdapterWorkbenchShellProps) {
  return (
    <div
      className={cn('console-page-stack flex flex-col gap-4', className)}
      data-slot="adapter-workbench-shell"
    >
      <header
        className="flex flex-wrap items-center justify-between gap-3"
        data-slot="adapter-workbench-topbar"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? (
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-ink"
              aria-hidden="true"
            >
              {icon}
            </span>
          ) : null}
          <h1 className="truncate text-lg font-semibold tracking-tight text-ink">
            {title}
          </h1>
          {statusSummary ? (
            <span
              className="inline-flex shrink-0 items-center rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
              data-slot="adapter-workbench-status-summary"
            >
              {statusSummary}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {secondaryAction ?? (onRefresh ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label={refreshLabel}
              title={refreshLabel}
            >
              <RefreshIcon spinning={refreshing} />
            </Button>
          ) : null)}
          {onAdd ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onAdd}
              disabled={addDisabled}
            >
              <PlusIcon />
              {addLabel}
            </Button>
          ) : null}
        </div>
      </header>

      {alert ? renderAlertStrip(alert, 'adapter-workbench-alert') : null}
      {notice ? renderAlertStrip(notice, 'adapter-workbench-notice') : null}

      {isEmpty && emptyGuide ? (
        <div data-slot="adapter-workbench-empty">{emptyGuide}</div>
      ) : (
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
          data-slot="adapter-account-grid"
        >
          {children}
        </div>
      )}

      {extraSlot ? (
        <section className="mt-2 flex flex-col gap-4" data-slot="adapter-workbench-extra">
          {extraSlot}
        </section>
      ) : null}

      {overlays}
    </div>
  );
}

/**
 * Universal adapter account card:
 * Top row (avatar + live dot + name + StatusBadge + mono subtitle + Switch + ⋮ menu)
 * Middle body (single-focus signal: adaptive telemetry strip / error callout / verify callout / muted note)
 * Footer (hairline divider + left subtle metadata + right contextual primary action)
 */
export function AdapterAccountCard({
  name,
  subtitle,
  avatarUrl,
  avatarFallback,
  state,
  statusLabel,
  enabled,
  toggleDisabled,
  toggleLabel,
  onToggleEnabled,
  menuItems,
  menuLabel = '更多操作',
  metrics,
  healthySummary,
  errorMessage,
  verifyMessage,
  note,
  footerMeta,
  primaryAction,
  secondaryAction,
  selected,
  className,
}: AdapterAccountCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const showImg = Boolean(avatarUrl) && !imgFailed;
  const resolvedLabel = statusLabel ?? STATE_DEFAULT_LABEL[state];
  const validMetrics = (metrics ?? []).filter((m) => String(m.value ?? '').trim() !== '' && String(m.value) !== '-' && String(m.value) !== '—');
  const normalItems = (menuItems ?? []).filter((item) => item.variant !== 'danger');
  const dangerItems = (menuItems ?? []).filter((item) => item.variant === 'danger');

  const metricGridClass = validMetrics.length >= 4
    ? 'grid-cols-2 sm:grid-cols-4'
    : validMetrics.length === 3
      ? 'grid-cols-3'
      : 'grid-cols-2';

  return (
    <Card
      className={cn(
        'flex flex-col gap-3 p-4 transition-colors',
        selected && 'ring-2 ring-primary/30',
        className,
      )}
      data-slot="adapter-account-card"
      data-state={state}
    >
      {/* Top row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative size-10 shrink-0">
            {showImg ? (
              <img
                src={avatarUrl}
                alt={name}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="size-10 rounded-full bg-sunken object-cover"
              />
            ) : (
              <div className="flex size-10 items-center justify-center rounded-full bg-sunken text-xs font-semibold text-ink">
                {initialsOf(name, avatarFallback)}
              </div>
            )}
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 size-3 rounded-full ring-2 ring-surface',
                STATE_DOT_CLASS[state],
              )}
              aria-hidden="true"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-semibold text-ink">{name}</span>
              <StatusBadge status={STATE_TO_STATUS[state]}>{resolvedLabel}</StatusBadge>
            </div>
            {subtitle ? (
              <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                {subtitle}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleEnabled ? (
            <Switch
              checked={Boolean(enabled)}
              disabled={toggleDisabled}
              onCheckedChange={onToggleEnabled}
              aria-label={toggleLabel ?? `启停 ${name}`}
            />
          ) : null}

          {menuItems && menuItems.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={menuLabel}
                >
                  <MoreVerticalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {normalItems.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    disabled={item.disabled}
                    onSelect={item.onSelect}
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
                {normalItems.length > 0 && dangerItems.length > 0 ? (
                  <DropdownMenuSeparator />
                ) : null}
                {dangerItems.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    variant="danger"
                    disabled={item.disabled}
                    onSelect={item.onSelect}
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      {/* Middle body: single-focus signal */}
      <div className="flex flex-col gap-2" data-slot="adapter-account-card-body">
        {state === 'online' ? (
          validMetrics.length > 0 ? (
            <div className={cn('grid gap-2', metricGridClass)}>
              {validMetrics.slice(0, 4).map((metric) => (
                <div
                  key={metric.label}
                  className="flex flex-col gap-0.5 rounded-lg bg-sunken px-3 py-2"
                >
                  <span className="truncate text-xs text-muted-foreground">{metric.label}</span>
                  <span className="truncate text-sm font-semibold tabular-nums text-ink">
                    {metric.value}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {healthySummary ?? '连接正常，已准备好收发消息。'}
            </p>
          )
        ) : state === 'error' ? (
          <div
            role="alert"
            className="rounded-xl bg-danger-bg px-3 py-2.5 text-sm leading-snug text-danger"
          >
            {errorMessage ?? '连接失败，请检查账号凭据或网络后重试。'}
          </div>
        ) : state === 'verify' ? (
          <div
            role="status"
            className="rounded-xl bg-warn-bg px-3 py-2.5 text-sm leading-snug text-warn"
          >
            {verifyMessage ?? '需要完成登录验证后才能上线。'}
          </div>
        ) : state === 'connecting' ? (
          <p className="text-sm text-muted-foreground">
            {note ?? '正在建立连接…'}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {note ?? '账号已停用，开启开关或点击启动即可上线。'}
          </p>
        )}
      </div>

      {/* Footer */}
      {(footerMeta || primaryAction || secondaryAction) ? (
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {footerMeta}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {secondaryAction ? (
              <Button
                type="button"
                variant={secondaryAction.variant ?? 'soft'}
                size="sm"
                disabled={secondaryAction.disabled}
                loading={secondaryAction.loading}
                onClick={secondaryAction.onClick}
              >
                {secondaryAction.label}
              </Button>
            ) : null}
            {primaryAction ? (
              <Button
                type="button"
                variant={primaryAction.variant ?? 'secondary'}
                size="sm"
                disabled={primaryAction.disabled}
                loading={primaryAction.loading}
                onClick={primaryAction.onClick}
              >
                {primaryAction.label}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Clean empty-state card for adapters with zero configured accounts.
 */
export function AdapterEmptyGuide({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  actionDisabled,
  secondaryAction,
  extra,
  className,
}: AdapterEmptyGuideProps) {
  return (
    <Card className={cn('p-6', className)} data-slot="adapter-empty-guide">
      <div className="flex flex-col items-center gap-4 text-center">
        {icon ? (
          <span className="flex size-12 items-center justify-center rounded-2xl bg-sunken text-ink">
            {icon}
          </span>
        ) : null}
        <EmptyState
          compact
          title={title}
          description={description}
          action={
            actionLabel && onAction ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={actionDisabled}
                  onClick={onAction}
                >
                  <PlusIcon />
                  {actionLabel}
                </Button>
                {secondaryAction}
              </div>
            ) : secondaryAction
          }
        />
        {extra ? <div className="w-full">{extra}</div> : null}
      </div>
    </Card>
  );
}
