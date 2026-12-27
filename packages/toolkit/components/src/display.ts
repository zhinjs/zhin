import { jsx, type JSXRenderable, type JSXElement } from "@zhin.js/jsx";
import { themeOf, displayProps } from "./theme.js";
import {
  cssLength,
  customizeRoot,
  themedDiv,
  themedColumn,
  themedLabel,
} from "./styles.js";
import type {
  KvRowProps,
  KvTableProps,
  KvGridProps,
  UsageBarProps,
  MetricBlockProps,
  StatChipProps,
  BarRowProps,
  TopicItemProps,
  QuoteCardProps,
  ProfileRowProps,
  BadgeProps,
  EmptyStateProps,
  CalloutProps,
  TimelineProps,
  TimelineItemProps,
  StepTrackerProps,
  StatusGridProps,
} from "./props.js";
import { Surface, Row } from "./layout.js";
import { barTone, rankAccent, tint } from "./utilities.js";

export function KvRow(props: KvRowProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    label,
    value,
    labelWidth = theme.layout.labelWidth,
    bold = false,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const labelCell = (label: JSXRenderable, width: number) =>
    themedLabel(theme, label, width);

  return customizeRoot(
    div(
      `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;margin:${theme.spacing.xs}px 0`,
      [
        labelCell(label, labelWidth),
        div(
          `display:flex;flex:1;min-width:0;color:${
            bold ? T.text : T.textSecondary
          };font-size:${theme.typography.sizes.body}px;line-height:${
            theme.typography.lineHeight
          };font-weight:${
            bold
              ? theme.typography.weights.strong
              : theme.typography.weights.normal
          }`,
          value
        ),
      ]
    ),
    props,
    theme,
    "KvRow"
  );
}

export function KvTable(props: KvTableProps): JSXElement {
  const theme = themeOf(props);
  const { rows, labelWidth = theme.layout.labelWidth } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    column(rows.map((row) => jsx(KvRow, { ...row, labelWidth }))),
    props,
    theme,
    "KvTable"
  );
}

export function KvGrid(props: KvGridProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    items,
    columns = 2,
    columnGap = theme.spacing.xl,
    rowGap = theme.spacing.sm,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    div(
      `display:grid;grid-template-columns:repeat(${columns},minmax(0,1fr));column-gap:${columnGap}px;row-gap:${rowGap}px;width:100%`,
      items.map((item) =>
        div(
          `display:flex;flex-direction:row;align-items:baseline;justify-content:space-between;gap:${theme.spacing.sm}px;min-width:0;padding:${theme.spacing.xs}px 0;border-bottom:${cssLength(theme.border.width)} ${theme.border.style} ${T.divider}`,
          [
            div(
              `color:${T.textMuted};font-size:${theme.typography.sizes.body}px;line-height:${theme.typography.lineHeight};white-space:nowrap`,
              item.label
            ),
            div(
              `color:${item.accent ?? (item.bold === false ? T.textSecondary : T.text)};font-size:${theme.typography.sizes.body}px;line-height:${theme.typography.lineHeight};font-weight:${item.bold === false ? theme.typography.weights.normal : theme.typography.weights.heading};font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap`,
              item.value
            ),
          ]
        )
      )
    ),
    props,
    theme,
    "KvGrid"
  );
}

export function UsageBar(props: UsageBarProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    percent,
    accent = T.accentMem,
    gradient,
    height = theme.layout.progressHeight,
    showLabel = true,
    label,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  const p = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent!)) : 0;
  const fillBg = gradient
    ? `linear-gradient(90deg, ${gradient[0]}, ${gradient[1]})`
    : barTone(p, accent, T);
  const labelText =
    label !== undefined
      ? label
      : !Number.isFinite(percent)
      ? theme.text.unavailable
      : `${percent!.toFixed(1)}%`;
  return customizeRoot(
    div(
      `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;width:100%`,
      [
        column(
          div(
            `width:${p}%;height:100%;background:${fillBg};border-radius:${cssLength(theme.radii.bar)}`
          ),
          `flex:1;min-width:0;height:${height}px;background:${T.barTrack};border-radius:${cssLength(
            theme.radii.bar
          )};overflow:hidden`
        ),
        showLabel
          ? div(
              `display:flex;justify-content:flex-end;color:${T.textMuted};font-size:${theme.typography.sizes.small}px;width:44px;text-align:right;flex-shrink:0;font-variant-numeric:tabular-nums`,
              labelText
            )
          : null,
      ]
    ),
    props,
    theme,
    "UsageBar"
  );
}

export function MetricBlock(props: MetricBlockProps): JSXRenderable {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    label,
    value,
    percent,
    accent = T.accentMem,
    layout = "inline",
    gradient,
    detailLeft,
    detailRight,
    labelWidth = theme.layout.labelWidth,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);
  const labelCell = (label: JSXRenderable, width: number) =>
    themedLabel(theme, label, width);

  if (value == null && !Number.isFinite(percent))
    return customizeRoot(null, props, theme, "MetricBlock");

  if (layout === "stacked") {
    const tone = Number.isFinite(percent) ? barTone(percent!, accent, T) : accent;
    const rightVal =
      value != null
        ? value
        : Number.isFinite(percent)
        ? `${percent!.toFixed(percent! % 1 === 0 ? 0 : 1)}%`
        : null;
    return customizeRoot(
      column(
        [
          div(
            `display:flex;flex-direction:row;align-items:baseline;justify-content:space-between;gap:${theme.spacing.sm}px`,
            [
              div(
                `color:${T.textSecondary};font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong}`,
                label
              ),
              rightVal != null
                ? div(
                    `color:${gradient ? gradient[1] : tone};font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.heading};font-variant-numeric:tabular-nums`,
                    rightVal
                  )
                : null,
            ]
          ),
          Number.isFinite(percent)
            ? jsx(UsageBar, { percent, accent: tone, gradient, showLabel: false })
            : null,
          detailLeft != null || detailRight != null
            ? div(
                `display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:${theme.spacing.sm}px;color:${T.textMuted};font-size:${theme.typography.sizes.small}px;font-variant-numeric:tabular-nums`,
                [
                  detailLeft != null ? div("", detailLeft) : null,
                  detailRight != null ? div(`margin-left:auto`, detailRight) : null,
                ]
              )
            : null,
        ],
        `width:100%;gap:${theme.spacing.xs}px;margin:${theme.spacing.xs}px 0`
      ),
      props,
      theme,
      "MetricBlock"
    );
  }

  return customizeRoot(
    div(
      `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;margin:${theme.spacing.xs}px 0`,
      [
        labelCell(label, labelWidth),
        column(
          [
            value != null
              ? div(
                  `color:${T.textSecondary};font-size:${theme.typography.sizes.body}px;line-height:${theme.typography.lineHeight};font-weight:${theme.typography.weights.strong};white-space:nowrap`,
                  value
                )
              : null,
            Number.isFinite(percent)
              ? jsx(UsageBar, { percent, accent, gradient })
              : null,
          ],
          `flex:1;min-width:0;gap:${theme.spacing.xs}px`
        ),
      ]
    ),
    props,
    theme,
    "MetricBlock"
  );
}

export function StatChip(props: StatChipProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    label,
    value,
    accent = T.accentMem,
    align = "left",
    valueFirst = false,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  const labelEl = div(
    `color:${T.textMuted};font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};letter-spacing:0.05em;text-transform:uppercase`,
    label
  );
  const valueEl = div(
    `color:${accent};font-size:${theme.typography.sizes.metric}px;font-weight:${theme.typography.weights.heading};line-height:1.2;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;white-space:nowrap`,
    value
  );

  return customizeRoot(
    jsx(Surface, {
      shadow: "sm",
      padding: `${theme.spacing.md}px`,
      style: `flex:1;min-width:0;gap:${theme.spacing.xs}px;${align === "center" ? "align-items:center;text-align:center;" : ""}`,
      children: valueFirst ? [valueEl, labelEl] : [labelEl, valueEl],
    }),
    props,
    theme,
    "StatChip"
  );
}

export function BarRow(props: BarRowProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { rank, label, value, percent, accent } = displayProps(props);
  const barAccent = rank != null ? rankAccent(rank, T) : accent ?? T.accentMem;
  const rankGradient: readonly [string, string] | undefined =
    rank === 1 && T.accentRank.startsWith("#")
      ? [tint(T.accentRank, 0.72), T.accentRank]
      : rank === 2 && T.accentDisk.startsWith("#")
      ? [tint(T.accentDisk, 0.72), T.accentDisk]
      : rank === 3 && T.accentCpu.startsWith("#")
      ? [tint(T.accentCpu, 0.72), T.accentCpu]
      : barAccent.startsWith("#")
      ? [tint(barAccent, 0.78), barAccent]
      : undefined;

  return customizeRoot(
    jsx(MetricBlock, {
      layout: "stacked",
      label: rank != null ? [rank, theme.text.rankSeparator, label] : label,
      value,
      percent,
      accent: barAccent,
      ...(rankGradient ? { gradient: rankGradient } : {}),
    }),
    props,
    theme,
    "BarRow"
  );
}

export function TopicItem(props: TopicItemProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { index, title, summary } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    jsx(Row, {
      gap: theme.spacing.md,
      style: `margin:${theme.spacing.xs}px 0`,
      align: "flex-start",
      children: [
        div(
          `display:flex;align-items:center;justify-content:center;width:22px;height:22px;min-width:22px;border-radius:999px;background:${tint(T.accentMem, 0.12)};color:${T.accentMem};font-size:${theme.typography.sizes.small}px;font-weight:${theme.typography.weights.heading};flex-shrink:0;font-variant-numeric:tabular-nums`,
          index
        ),
        column(
          [
            div(
              `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${T.text};line-height:${theme.typography.lineHeight}`,
              title
            ),
            summary != null
              ? div(
                  `font-size:${theme.typography.sizes.small}px;color:${T.textMuted};line-height:${theme.typography.lineHeight}`,
                  summary
                )
              : null,
          ],
          `flex:1;min-width:0;gap:${theme.spacing.xs}px`
        ),
      ],
    }),
    props,
    theme,
    "TopicItem"
  );
}

export function QuoteCard(props: QuoteCardProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { index, content, author, reason } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    jsx(Surface, {
      padding: `${theme.spacing.sm}px ${theme.spacing.md}px`,
      style: `gap:${theme.spacing.xs}px;margin:${theme.spacing.xs}px 0;background:linear-gradient(135deg, ${tint(T.accentMem, 0.06)}, ${tint(T.accentDisk, 0.05)})`,
      children: [
        index != null
          ? div(
              `font-size:${theme.typography.sizes.small}px;color:${T.textMuted}`,
              [theme.text.indexPrefix, index]
            )
          : null,
        div(
          `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${T.text};line-height:${theme.typography.lineHeight}`,
          [theme.text.quoteOpen, content, theme.text.quoteClose]
        ),
        div(
          `font-size:${theme.typography.sizes.small}px;color:${T.textSecondary}`,
          [author, reason != null ? [theme.text.reasonSeparator, reason] : null]
        ),
      ],
    }),
    props,
    theme,
    "QuoteCard"
  );
}

export function ProfileRow(props: ProfileRowProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { index, name, badge, reason } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    jsx(Row, {
      gap: theme.spacing.md,
      style: `margin:${theme.spacing.xs}px 0`,
      align: "center",
      children: [
        index != null
          ? div(
              `display:flex;align-items:center;justify-content:center;width:24px;height:24px;min-width:24px;border-radius:999px;background:${tint(T.accentDisk, 0.12)};color:${T.accentDisk};font-size:${theme.typography.sizes.small}px;font-weight:${theme.typography.weights.heading};flex-shrink:0;font-variant-numeric:tabular-nums`,
              index
            )
          : null,
        column(
          [
            jsx(Row, {
              gap: theme.spacing.sm,
              align: "center",
              wrap: true,
              children: [
                div(
                  `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${T.text}`,
                  name
                ),
                badge != null
                  ? div(
                      `font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};color:${T.accentSwap};background:${tint(T.accentSwap, 0.1)};padding:${theme.spacing.xs}px ${theme.spacing.sm}px;border-radius:999px;line-height:1.2`,
                      badge
                    )
                  : null,
              ],
            }),
            reason != null
              ? div(
                  `font-size:${theme.typography.sizes.small}px;color:${T.textMuted}`,
                  reason
                )
              : null,
          ],
          `flex:1;min-width:0;gap:${theme.spacing.xs}px`
        ),
      ],
    }),
    props,
    theme,
    "ProfileRow"
  );
}

export function Badge(props: BadgeProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { text, children, accent = T.accentSwap } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    div(
      `display:inline-flex;align-items:center;width:fit-content;padding:${theme.spacing.xs}px ${theme.spacing.sm}px;border-radius:999px;background:${tint(accent, 0.12)};border:1px solid ${tint(accent, 0.24)};font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};line-height:1.35;color:${accent};white-space:nowrap`,
      text === undefined ? children : text
    ),
    props,
    theme,
    "Badge"
  );
}

export function EmptyState(props: EmptyStateProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { message = theme.text.emptyState } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    jsx(Surface, {
      padding: `${theme.spacing.sm}px ${theme.spacing.md}px`,
      style: `margin:${theme.spacing.xs}px 0`,
      children: div(
        `color:${T.textSecondary};font-size:${theme.typography.sizes.small}px;line-height:${theme.typography.lineHeight}`,
        message
      ),
    }),
    props,
    theme,
    "EmptyState"
  );
}

export function Callout(props: CalloutProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    title,
    message,
    children,
    tone = "info",
    accent,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  const resolvedAccent =
    accent ??
    (tone === "danger"
      ? T.barCrit
      : tone === "warning"
      ? T.barWarn
      : tone === "success"
      ? T.accentCpu
      : T.accentMem);
  const body = message === undefined ? children : message;

  return customizeRoot(
    jsx(Surface, {
      padding: `${theme.spacing.sm}px ${theme.spacing.md}px`,
      style: `margin:${theme.spacing.xs}px 0;background:${tint(resolvedAccent, 0.08)};border:1px solid ${tint(resolvedAccent, 0.22)}`,
      children: column(
        [
          title != null
            ? div(
                `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${resolvedAccent}`,
                title
              )
            : null,
          body != null
            ? div(
                `font-size:${theme.typography.sizes.small}px;color:${T.textSecondary};line-height:${theme.typography.lineHeight}`,
                body
              )
            : null,
        ],
        `gap:${theme.spacing.xs}px`
      ),
    }),
    props,
    theme,
    "Callout"
  );
}

export function TimelineItem(props: TimelineItemProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    title,
    description,
    time,
    badge,
    accent = T.accentMem,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    jsx(Row, {
      align: "flex-start",
      gap: theme.spacing.sm,
      style: `margin:${theme.spacing.xs}px 0`,
      children: [
        div(
          `width:${theme.spacing.sm}px;height:${theme.spacing.sm}px;border-radius:50%;background:${accent};box-shadow:0 0 0 3px ${tint(accent, 0.18)};margin:${theme.spacing.xs}px 0;flex-shrink:0`
        ),
        column(
          [
            jsx(Row, {
              justify: "space-between",
              align: "center",
              gap: theme.spacing.sm,
              children: [
                jsx(Row, {
                  align: "center",
                  gap: theme.spacing.sm,
                  children: [
                    div(
                      `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${T.text}`,
                      title
                    ),
                    badge != null
                      ? div(
                          `font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};color:${accent};background:${tint(accent, 0.1)};padding:${theme.spacing.xs}px ${theme.spacing.sm}px;border-radius:999px;line-height:1.2`,
                          badge
                        )
                      : null,
                  ],
                }),
                time != null
                  ? div(
                      `font-size:${theme.typography.sizes.caption}px;color:${T.textMuted}`,
                      time
                    )
                  : null,
              ],
            }),
            description != null
              ? div(
                  `font-size:${theme.typography.sizes.small}px;color:${T.textSecondary};line-height:${theme.typography.lineHeight}`,
                  description
                )
              : null,
          ],
          `flex:1;min-width:0;gap:${theme.spacing.xs}px`
        ),
      ],
    }),
    props,
    theme,
    "TimelineItem"
  );
}

export function Timeline(props: TimelineProps): JSXElement {
  const theme = themeOf(props);
  const { items, children } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    column([
      items?.map((item) => jsx(TimelineItem, { ...item })),
      children,
    ]),
    props,
    theme,
    "Timeline"
  );
}

export function StepTracker(props: StepTrackerProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { steps, current = 0, accent = T.accentMem } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    jsx(Row, {
      align: "flex-start",
      gap: theme.spacing.sm,
      style: `margin:${theme.spacing.xs}px 0`,
      children: steps.map((step, idx) => {
        const status =
          step.status ??
          (idx < current ? "done" : idx === current ? "active" : "pending");
        const color =
          status === "done"
            ? T.accentCpu
            : status === "active"
            ? accent
            : T.textMuted;
        return column(
          [
            div(
              `width:100%;height:${theme.spacing.xs}px;border-radius:${cssLength(theme.radii.bar)};background:${
                status === "pending" ? T.barTrack : color
              }`
            ),
            div(
              `font-size:${theme.typography.sizes.small}px;font-weight:${
                status === "pending"
                  ? theme.typography.weights.normal
                  : theme.typography.weights.strong
              };color:${status === "pending" ? T.textMuted : T.text}`,
              step.label
            ),
            step.subtitle != null
              ? div(
                  `font-size:${theme.typography.sizes.tiny}px;color:${T.textMuted}`,
                  step.subtitle
                )
              : null,
          ],
          `flex:1;min-width:0;gap:${theme.spacing.xs}px`
        );
      }),
    }),
    props,
    theme,
    "StepTracker"
  );
}

export function StatusGrid(props: StatusGridProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { items, columns = 2 } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  const cells = items.map((item) => {
    const dotColor =
      item.accent ??
      (item.status === "ok"
        ? T.accentCpu
        : item.status === "warn"
        ? T.barWarn
        : item.status === "crit"
        ? T.barCrit
        : T.textMuted);
    return jsx(Surface, {
      padding: `${theme.spacing.sm}px ${theme.spacing.md}px`,
      children: jsx(Row, {
        justify: "space-between",
        align: "center",
        gap: theme.spacing.sm,
        children: [
          jsx(Row, {
            align: "center",
            gap: theme.spacing.sm,
            children: [
              div(
                `width:${theme.spacing.sm}px;height:${theme.spacing.sm}px;border-radius:50%;background:${dotColor};box-shadow:0 0 0 3px ${tint(dotColor, 0.18)};flex-shrink:0`
              ),
              div(
                `font-size:${theme.typography.sizes.small}px;color:${T.textSecondary}`,
                item.label
              ),
            ],
          }),
          div(
            `font-size:${theme.typography.sizes.body}px;font-weight:${theme.typography.weights.strong};color:${T.text};font-variant-numeric:tabular-nums`,
            item.value
          ),
        ],
      }),
    });
  });

  return customizeRoot(
    div(
      `display:grid;grid-template-columns:repeat(${Math.max(1, columns)}, minmax(0, 1fr));gap:${theme.spacing.sm}px;margin:${theme.spacing.xs}px 0`,
      cells
    ),
    props,
    theme,
    "StatusGrid"
  );
}
