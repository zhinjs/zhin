import { Fragment, type ReactNode } from 'react'
import { ArrowRight, QrCode } from 'lucide-react'
import { cn } from '../cn.js'
import { useConsoleUiI18n } from '../i18n/index.js'
import { CONSOLE_ICON_STROKE_WIDTH } from './icon.js'
import { ListItemButton } from './ui/list-item-button.js'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from './ui/sheet.js'

export type WorkbenchHeroTone = 'cyan' | 'emerald' | 'indigo' | 'amber' | 'neutral'
export type WorkbenchStatusTone = 'online' | 'warning' | 'danger' | 'idle'
export type WorkbenchMetricTone = 'default' | 'primary' | 'success' | 'warning' | 'danger'
export type MasterDetailRailWidth = 'compact' | 'default' | 'wide'
export type PipelineStepStatus = 'active' | 'ready' | 'warning' | 'danger' | 'idle'
export type WorkbenchDrawerSize = 'default' | 'wide'

const HERO_TONES = new Set<WorkbenchHeroTone>(['cyan', 'emerald', 'indigo', 'amber', 'neutral'])
const STATUS_TONES = new Set<WorkbenchStatusTone>(['online', 'warning', 'danger', 'idle'])
const METRIC_TONES = new Set<WorkbenchMetricTone>(['default', 'primary', 'success', 'warning', 'danger'])
const RAIL_WIDTHS = new Set<MasterDetailRailWidth>(['compact', 'default', 'wide'])
const PIPELINE_STATUSES = new Set<PipelineStepStatus>(['active', 'ready', 'warning', 'danger', 'idle'])
const DRAWER_SIZES = new Set<WorkbenchDrawerSize>(['default', 'wide'])

function resolveHeroTone(tone?: WorkbenchHeroTone): WorkbenchHeroTone {
  return tone && HERO_TONES.has(tone) ? tone : 'cyan'
}

function resolveStatusTone(tone?: WorkbenchStatusTone): WorkbenchStatusTone {
  return tone && STATUS_TONES.has(tone) ? tone : 'idle'
}

function resolveMetricTone(tone?: WorkbenchMetricTone): WorkbenchMetricTone {
  return tone && METRIC_TONES.has(tone) ? tone : 'default'
}

function resolveRailWidth(width?: MasterDetailRailWidth): MasterDetailRailWidth {
  return width && RAIL_WIDTHS.has(width) ? width : 'default'
}

function resolvePipelineStatus(status?: PipelineStepStatus): PipelineStepStatus {
  return status && PIPELINE_STATUSES.has(status) ? status : 'idle'
}

function resolveDrawerSize(size?: WorkbenchDrawerSize): WorkbenchDrawerSize {
  return size && DRAWER_SIZES.has(size) ? size : 'default'
}

/* ───────────────────────────── 1. WorkbenchHero ───────────────────────────── */

export interface WorkbenchHeroStatus {
  label: ReactNode
  tone?: WorkbenchStatusTone
  pulse?: boolean
}

export interface WorkbenchHeroMetric {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: WorkbenchMetricTone
}

export interface WorkbenchHeroProps {
  icon?: ReactNode
  title?: ReactNode
  subtitle?: ReactNode
  status?: WorkbenchHeroStatus
  badges?: ReactNode
  actions?: ReactNode
  metrics?: readonly WorkbenchHeroMetric[]
  tone?: WorkbenchHeroTone
  className?: string
}

/**
 * Frosted soft-gradient workbench hero card with optional status pill, action slot, and an embedded
 * compact single-row metrics strip (replaces PageHeader + 4-card StatGrid stacks).
 */
export function WorkbenchHero({
  icon,
  title,
  subtitle,
  status,
  badges,
  actions,
  metrics,
  tone,
  className,
}: WorkbenchHeroProps) {
  const resolvedTone = resolveHeroTone(tone)
  const safeMetrics = Array.isArray(metrics)
    ? metrics.filter((item): item is WorkbenchHeroMetric => item != null && typeof item === 'object')
    : []
  const hasStatus = status != null && typeof status === 'object' && status.label != null
  const statusTone = hasStatus ? resolveStatusTone(status.tone) : 'idle'
  const hasIdentity = icon != null || title != null || subtitle != null || hasStatus || badges != null
  const hasMain = hasIdentity || actions != null

  return (
    <section
      data-slot="workbench-hero"
      data-tone={resolvedTone}
      className={cn('console-cq console-wb-hero', className)}
    >
      {hasMain ? (
        <div className="console-wb-hero-main">
          {hasIdentity ? (
            <div className="console-wb-hero-identity">
              {icon != null ? (
                <span className="console-wb-hero-icon" aria-hidden="true">
                  {icon}
                </span>
              ) : null}
              <div className="console-wb-hero-heading">
                {title != null || hasStatus || badges != null ? (
                  <div className="console-wb-hero-title-row">
                    {title != null ? <h1 className="console-wb-hero-title">{title}</h1> : null}
                    {hasStatus ? (
                      <span
                        className="console-wb-status-pill"
                        data-slot="workbench-status"
                        data-tone={statusTone}
                      >
                        <span
                          aria-hidden="true"
                          className="console-wb-dot"
                          data-pulse={status.pulse ? 'true' : undefined}
                        />
                        <span>{status.label}</span>
                      </span>
                    ) : null}
                    {badges != null ? (
                      <div className="console-wb-hero-badges">{badges}</div>
                    ) : null}
                  </div>
                ) : null}
                {subtitle != null ? <p className="console-wb-hero-subtitle">{subtitle}</p> : null}
              </div>
            </div>
          ) : null}
          {actions != null ? <div className="console-wb-hero-actions">{actions}</div> : null}
        </div>
      ) : null}

      {safeMetrics.length > 0 ? (
        <dl className="console-wb-hero-metrics" data-slot="workbench-metrics">
          {safeMetrics.map((metric, index) => (
            <div
              key={index}
              className="console-wb-hero-metric"
              data-tone={resolveMetricTone(metric.tone)}
            >
              <dt className="console-wb-hero-metric-label">{metric.label}</dt>
              <dd className="console-wb-hero-metric-value m-0">{metric.value}</dd>
              {metric.hint != null ? (
                <dd className="console-wb-hero-metric-hint m-0">{metric.hint}</dd>
              ) : null}
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  )
}

/* ───────────────────────── 2. MasterDetailWorkbench ───────────────────────── */

export interface MasterDetailWorkbenchProps {
  railHeader?: ReactNode
  rail?: ReactNode
  railFooter?: ReactNode
  stage?: ReactNode
  railWidth?: MasterDetailRailWidth
  className?: string
}

/**
 * Two-column master-detail workbench that splits into sticky left rail + main stage on 1280px
 * laptop containers (`>= 48rem`) and stacks vertically on narrower containers.
 */
export function MasterDetailWorkbench({
  railHeader,
  rail,
  railFooter,
  stage,
  railWidth,
  className,
}: MasterDetailWorkbenchProps) {
  const resolvedWidth = resolveRailWidth(railWidth)
  const hasRail = railHeader != null || rail != null || railFooter != null

  return (
    <div
      data-slot="master-detail-workbench"
      className={cn('console-cq console-wb-master-detail-frame', className)}
    >
      <div className="console-wb-master-detail" data-rail-width={resolvedWidth}>
        {hasRail ? (
          <aside className="console-wb-rail" data-slot="workbench-rail">
            <div className="console-wb-rail-panel">
              {railHeader != null ? (
                <div className="console-wb-rail-header">{railHeader}</div>
              ) : null}
              {rail != null ? <div className="console-wb-rail-body">{rail}</div> : null}
              {railFooter != null ? (
                <div className="console-wb-rail-footer">{railFooter}</div>
              ) : null}
            </div>
          </aside>
        ) : null}
        <div className="console-wb-stage" data-slot="workbench-stage">
          {stage}
        </div>
      </div>
    </div>
  )
}

/* ────────────────────────────── 3. BotRailItem ────────────────────────────── */

export interface BotRailItemStatus {
  label?: ReactNode
  tone?: WorkbenchStatusTone
  pulse?: boolean
}

export interface BotRailItemProps {
  icon?: ReactNode
  avatar?: ReactNode
  title?: ReactNode
  subtitle?: ReactNode
  status?: WorkbenchStatusTone | BotRailItemStatus
  pulse?: boolean
  badge?: ReactNode
  actions?: ReactNode
  selected?: boolean
  disabled?: boolean
  onClick?: () => void
  badgeCount?: number
  className?: string
}

/**
 * Accessible master-rail selector row with avatar/icon, live status dot (with optional pulse),
 * monospace subtitle, right-side badge/action slots without nested buttons, and 44px touch height.
 */
export function BotRailItem({
  icon,
  avatar,
  title,
  subtitle,
  status,
  pulse,
  badge,
  actions,
  selected,
  disabled,
  onClick,
  badgeCount,
  className,
}: BotRailItemProps) {
  const rawTone = typeof status === 'object' && status !== null ? status.tone : status
  const resolvedTone = rawTone && STATUS_TONES.has(rawTone) ? rawTone : undefined
  const shouldPulse =
    typeof pulse === 'boolean'
      ? pulse
      : typeof status === 'object' && status !== null && typeof status.pulse === 'boolean'
        ? status.pulse
        : resolvedTone === 'online'
  const statusLabel = typeof status === 'object' && status !== null ? status.label : undefined
  const visual = avatar ?? icon
  const countValue =
    typeof badgeCount === 'number' && Number.isFinite(badgeCount) && badgeCount > 0
      ? Math.floor(badgeCount)
      : 0
  const hasEnd = countValue > 0 || badge != null || actions != null

  const mainContent = (
    <>
      {visual != null ? (
        <span className="console-wb-rail-item-avatar" aria-hidden="true">
          {visual}
          {resolvedTone ? (
            <span className="console-wb-rail-item-status-badge" data-tone={resolvedTone}>
              <span
                className="console-wb-dot"
                data-pulse={shouldPulse ? 'true' : undefined}
              />
            </span>
          ) : null}
        </span>
      ) : null}
      <span className="console-wb-rail-item-text">
        {title != null || (visual == null && resolvedTone) ? (
          <span className="console-wb-rail-item-title-row">
            {visual == null && resolvedTone ? (
              <span
                aria-hidden="true"
                className="console-wb-dot console-wb-rail-item-inline-dot"
                data-tone={resolvedTone}
                data-pulse={shouldPulse ? 'true' : undefined}
              />
            ) : null}
            {title != null ? <span className="console-wb-rail-item-title">{title}</span> : null}
          </span>
        ) : null}
        {subtitle != null ? (
          <span className="console-wb-rail-item-subtitle">{subtitle}</span>
        ) : null}
        {statusLabel != null ? <span className="sr-only">{statusLabel}</span> : null}
      </span>
    </>
  )

  return (
    <div
      data-slot="bot-rail-item"
      data-selected={selected ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={cn('console-wb-rail-item', className)}
    >
      {onClick ? (
        <ListItemButton
          className="console-wb-rail-item-trigger"
          disabled={disabled}
          aria-pressed={selected}
          onClick={onClick}
        >
          {mainContent}
        </ListItemButton>
      ) : (
        <div className="console-wb-rail-item-trigger">{mainContent}</div>
      )}
      {hasEnd ? (
        <div className="console-wb-rail-item-end">
          {countValue > 0 ? (
            <span className="console-wb-count-badge" data-slot="workbench-count-badge">
              {countValue > 99 ? '99+' : countValue}
            </span>
          ) : null}
          {badge}
          {actions}
        </div>
      ) : null}
    </div>
  )
}

/* ────────────────────────────── 4. PipelineFlow ────────────────────────────── */

export interface PipelineStep {
  id: string
  icon?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  value?: ReactNode
  status?: PipelineStepStatus
  action?: ReactNode
}

export interface PipelineFlowProps {
  steps?: readonly PipelineStep[]
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}

/**
 * Visualizes a horizontal protocol, webhook, or signature pipeline with directional connectors;
 * automatically collapses into a vertical step chain below 48rem container width.
 */
export function PipelineFlow({
  steps,
  title,
  description,
  actions,
  className,
}: PipelineFlowProps) {
  const safeSteps = Array.isArray(steps)
    ? steps.filter((step): step is PipelineStep => step != null && typeof step === 'object')
    : []
  const hasHeader = title != null || description != null || actions != null

  return (
    <section
      data-slot="pipeline-flow"
      className={cn('console-cq console-wb-pipeline', className)}
    >
      {hasHeader ? (
        <div className="console-wb-pipeline-head">
          {title != null || description != null ? (
            <div className="console-wb-pipeline-heading">
              {title != null ? <h2 className="console-wb-pipeline-title">{title}</h2> : null}
              {description != null ? (
                <p className="console-wb-pipeline-description">{description}</p>
              ) : null}
            </div>
          ) : null}
          {actions != null ? <div className="console-wb-pipeline-actions">{actions}</div> : null}
        </div>
      ) : null}

      {safeSteps.length > 0 ? (
        <ol className="console-wb-pipeline-list">
          {safeSteps.map((step, index) => {
            const stepStatus = resolvePipelineStatus(step.status)
            const key = step.id ?? String(index)
            return (
              <Fragment key={key}>
                <li
                  className="console-wb-pipeline-step"
                  data-slot="pipeline-step"
                  data-status={stepStatus}
                >
                  <div className="console-wb-pipeline-step-head">
                    {step.icon != null ? (
                      <span className="console-wb-pipeline-step-icon" aria-hidden="true">
                        {step.icon}
                      </span>
                    ) : null}
                    <span
                      aria-hidden="true"
                      className="console-wb-dot console-wb-pipeline-step-dot"
                      data-status={stepStatus}
                      data-pulse={stepStatus === 'active' ? 'true' : undefined}
                    />
                    {step.title != null ? (
                      <span className="console-wb-pipeline-step-title">{step.title}</span>
                    ) : null}
                  </div>
                  {step.subtitle != null ? (
                    <span className="console-wb-pipeline-step-subtitle">{step.subtitle}</span>
                  ) : null}
                  {step.value != null ? (
                    <span className="console-wb-pipeline-step-value">{step.value}</span>
                  ) : null}
                  {step.action != null ? (
                    <div className="console-wb-pipeline-step-action">{step.action}</div>
                  ) : null}
                </li>
                {index < safeSteps.length - 1 ? (
                  <li aria-hidden="true" className="console-wb-pipeline-connector">
                    <ArrowRight strokeWidth={CONSOLE_ICON_STROKE_WIDTH} />
                  </li>
                ) : null}
              </Fragment>
            )
          })}
        </ol>
      ) : null}
    </section>
  )
}

/* ────────────────────────────── 5. QrStageCard ────────────────────────────── */

export interface QrStageStatus {
  label: ReactNode
  tone?: WorkbenchStatusTone
  pulse?: boolean
}

export interface QrStageCardProps {
  title?: ReactNode
  description?: ReactNode
  status?: QrStageStatus
  qrContent?: ReactNode
  countdown?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  className?: string
}

/**
 * Centered QR login and challenge verification stage card with white-backed QR framing, four
 * corner viewfinder brackets, live status pill, countdown/hint, and inline action area.
 */
export function QrStageCard({
  title,
  description,
  status,
  qrContent,
  countdown,
  actions,
  footer,
  className,
}: QrStageCardProps) {
  const hasStatus = status != null && typeof status === 'object' && status.label != null
  const statusTone = hasStatus ? resolveStatusTone(status.tone) : 'idle'
  const hasHead = hasStatus || title != null || description != null

  return (
    <section
      data-slot="qr-stage-card"
      className={cn('console-cq console-wb-qr-card', className)}
    >
      {hasHead ? (
        <div className="console-wb-qr-head">
          {hasStatus ? (
            <span
              className="console-wb-status-pill"
              data-slot="workbench-status"
              data-tone={statusTone}
            >
              <span
                aria-hidden="true"
                className="console-wb-dot"
                data-pulse={status.pulse ? 'true' : undefined}
              />
              <span>{status.label}</span>
            </span>
          ) : null}
          {title != null ? <h2 className="console-wb-qr-title">{title}</h2> : null}
          {description != null ? (
            <p className="console-wb-qr-description">{description}</p>
          ) : null}
        </div>
      ) : null}

      <div className="console-wb-qr-stage">
        <span aria-hidden="true" className="console-wb-qr-corner" data-corner="tl" />
        <span aria-hidden="true" className="console-wb-qr-corner" data-corner="tr" />
        <span aria-hidden="true" className="console-wb-qr-corner" data-corner="bl" />
        <span aria-hidden="true" className="console-wb-qr-corner" data-corner="br" />
        {qrContent != null ? (
          <div className="console-wb-qr-frame">{qrContent}</div>
        ) : (
          <div className="console-wb-qr-placeholder" aria-hidden="true">
            <QrCode strokeWidth={CONSOLE_ICON_STROKE_WIDTH} />
          </div>
        )}
      </div>

      {countdown != null ? <div className="console-wb-qr-countdown">{countdown}</div> : null}
      {actions != null ? <div className="console-wb-qr-actions">{actions}</div> : null}
      {footer != null ? <div className="console-wb-qr-footer">{footer}</div> : null}
    </section>
  )
}

/* ───────────────────────────── 6. WorkbenchDrawer ───────────────────────────── */

export interface WorkbenchDrawerProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title?: ReactNode
  description?: ReactNode
  footer?: ReactNode
  size?: WorkbenchDrawerSize
  children?: ReactNode
  className?: string
}

/**
 * Right-side edit and diagnostics drawer built on `Sheet` (`default` 30rem / `wide` 42rem on web,
 * collapsing to a bottom sheet below 40rem).
 */
export function WorkbenchDrawer({
  open = false,
  onOpenChange,
  title,
  description,
  footer,
  size,
  children,
  className,
}: WorkbenchDrawerProps) {
  const i18n = useConsoleUiI18n()
  const resolvedSize = resolveDrawerSize(size)

  return (
    <Sheet open={Boolean(open)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-size={resolvedSize}
        className={cn(
          'console-wb-drawer',
          resolvedSize === 'wide' && 'console-wb-drawer-wide',
          className,
        )}
        {...(description == null ? { 'aria-describedby': undefined } : {})}
      >
        <SheetHeader>
          {title != null ? (
            <SheetTitle>{title}</SheetTitle>
          ) : (
            <SheetTitle className="sr-only">{i18n.t('listDetail.detail')}</SheetTitle>
          )}
          {description != null ? <SheetDescription>{description}</SheetDescription> : null}
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
        {footer != null ? <SheetFooter>{footer}</SheetFooter> : null}
      </SheetContent>
    </Sheet>
  )
}
