import type { JSXRenderable } from "@zhin.js/jsx";
import type { ComponentProps } from "./theme.js";

export interface CardCanvasProps extends ComponentProps {
  children?: JSXRenderable;
  width?: number;
  backgroundColor?: string;
  padding?: string;
}

export interface CardProps extends ComponentProps {
  children?: JSXRenderable;
}

export interface SurfaceProps extends ComponentProps {
  children?: JSXRenderable;
  shadow?: "sm" | "md";
  padding?: string;
  style?: string;
}

export interface CardHeaderProps extends ComponentProps {
  title: JSXRenderable;
  subtitle?: JSXRenderable;
  badge?: JSXRenderable;
  /** Optional account avatar image URL or custom JSX node displayed to the left of the title. */
  avatar?: string | JSXRenderable;
  /** Avatar border style (`"accent"` default, or `"rainbow"` for iridescent cyber-neon ring; defaults to `"rainbow"` in `"aurora"` variant). */
  avatarRing?: "accent" | "rainbow";
  /** Header visual style: `"plain"` (default) or `"aurora"` (pastel cyber-neon header wash with iridescent bottom hairline). */
  variant?: "plain" | "aurora";
  /** Optional status indicator dot inside the badge pill (`true` uses `accentCpu`, or pass a color). */
  statusDot?: boolean | string;
  /** Optional right-aligned summary node (e.g. uptime counter), rendered opposite the title/avatar. */
  right?: JSXRenderable;
}

export interface CardFooterProps extends ComponentProps {
  /** Left-aligned brand label or footnote (falls back to `theme.brand?.name`). */
  left?: JSXRenderable;
  /** Right-aligned tagline, timestamp or page indicator (falls back to `theme.brand?.tagline`). */
  right?: JSXRenderable;
  children?: JSXRenderable;
}

export interface RowProps extends ComponentProps {
  children?: JSXRenderable;
  gap?: number;
  align?: string;
  justify?: string;
  wrap?: boolean;
  style?: string;
}

export interface ColProps extends ComponentProps {
  children?: JSXRenderable;
  gap?: number;
  align?: string;
  style?: string;
}

export interface DividerProps extends ComponentProps {
  margin?: string;
}

export interface SectionProps extends ComponentProps {
  title: JSXRenderable;
  children?: JSXRenderable;
  /** `"plain"` (default divider section) or `"panel"` (elevated surface card panel). */
  variant?: "plain" | "panel";
  /** Optional colored dot displayed before the section title. */
  dotColor?: string;
  /** Optional custom icon node (e.g. rainbow SVG) displayed before the section title. */
  icon?: JSXRenderable;
  /** Optional right-aligned extra node in the section header (e.g. a rate badge like `4/min`). */
  extra?: JSXRenderable;
}

export interface KvGridItem {
  readonly label: JSXRenderable;
  readonly value: JSXRenderable;
  /** Optional accent color for the right-aligned value. */
  readonly accent?: string;
  readonly bold?: boolean;
}

export interface KvGridProps extends ComponentProps {
  items: readonly KvGridItem[];
  /** Number of symmetric columns (default `2`). */
  columns?: 2 | 3;
  /** Gap between columns in px (default `24`). */
  columnGap?: number;
  /** Gap between rows in px (default `8`). */
  rowGap?: number;
}

export interface KvRowProps extends ComponentProps {
  label: JSXRenderable;
  value: JSXRenderable;
  labelWidth?: number;
  bold?: boolean;
}

export interface KvTableProps extends ComponentProps {
  rows: ReadonlyArray<Pick<KvRowProps, "label" | "value" | "bold">>;
  labelWidth?: number;
}

export interface UsageBarProps extends ComponentProps {
  percent?: number;
  accent?: string;
  /** Optional `[startColor, endColor]` gradient fill for the progress bar. */
  gradient?: readonly [string, string];
  /** Override progress bar height in px. */
  height?: number;
  showLabel?: boolean;
  /** 覆盖右侧百分比文案 */
  label?: JSXRenderable;
}

export interface MetricBlockProps extends ComponentProps {
  label: JSXRenderable;
  value?: JSXRenderable;
  percent?: number;
  accent?: string;
  /** `"inline"` (default horizontal) or `"stacked"` (label + value row, gradient bar, optional bottom details). */
  layout?: "inline" | "stacked";
  /** Optional `[startColor, endColor]` gradient fill when rendering the progress bar. */
  gradient?: readonly [string, string];
  /** Bottom-left detail text in `"stacked"` layout (e.g. `"17.05 GB"` or `"Apple M4 · 10 核"`). */
  detailLeft?: JSXRenderable;
  /** Bottom-right detail text in `"stacked"` layout (e.g. `"17.18 GB"`). */
  detailRight?: JSXRenderable;
  labelWidth?: number;
}

export interface DualSectionProps extends ComponentProps {
  left: {
    title: JSXRenderable;
    rows: ReadonlyArray<Pick<KvRowProps, "label" | "value" | "bold">>;
  };
  right: {
    title: JSXRenderable;
    rows: ReadonlyArray<Pick<KvRowProps, "label" | "value" | "bold">>;
  };
}

export interface StatChipProps extends ComponentProps {
  label: JSXRenderable;
  value: JSXRenderable;
  accent?: string;
  /** Text alignment inside the chip (default `"left"`). */
  align?: "left" | "center";
  /** Render the large metric value above the label when `true`. */
  valueFirst?: boolean;
}

export interface BarRowProps extends ComponentProps {
  rank?: number;
  label: JSXRenderable;
  value: JSXRenderable;
  percent: number;
  accent?: string;
}

export interface BarChartProps extends ComponentProps {
  values: readonly number[];
  peakIndex?: number;
  height?: number;
  accent?: string;
  peakAccent?: string;
  tickLabels?: readonly [JSXRenderable, JSXRenderable, JSXRenderable];
  showPeakValue?: boolean;
  /** Optional custom image URL per bar (rendered above the bar). */
  images?: readonly (string | undefined)[];
  /** Optional custom icon node per bar (rendered above the bar). */
  icons?: readonly JSXRenderable[];
  /** Optional custom background watermark/texture image URL. */
  backgroundImage?: string;
}

export interface RadarChartProps extends ComponentProps {
  labels: readonly JSXRenderable[];
  values: readonly number[];
  max?: number;
  size?: number;
  accent?: string;
  fill?: string;
  /** Optional custom image URL rendered at the radar center. */
  centerImage?: string;
  /** Optional custom icon node rendered at the radar center. */
  centerIcon?: JSXRenderable;
}

export interface SparklineProps extends ComponentProps {
  values: readonly number[];
  width?: number;
  height?: number;
  accent?: string;
  /** Optional custom image URL rendered at the last data point. */
  endImage?: string;
}

export interface TopicItemProps extends ComponentProps {
  index: number;
  title: JSXRenderable;
  summary?: JSXRenderable;
}

export interface QuoteCardProps extends ComponentProps {
  index?: number;
  content: JSXRenderable;
  author: JSXRenderable;
  reason?: JSXRenderable;
}

export interface ProfileRowProps extends ComponentProps {
  index?: number;
  name: JSXRenderable;
  badge?: JSXRenderable;
  reason?: JSXRenderable;
}

export interface BadgeProps extends ComponentProps {
  children?: JSXRenderable;
  text?: JSXRenderable;
  accent?: string;
}

export interface EmptyStateProps extends ComponentProps {
  message?: JSXRenderable;
}

export interface DonutChartProps extends ComponentProps {
  percent?: number;
  segments?: ReadonlyArray<{
    readonly value: number;
    readonly color: string;
    readonly label?: JSXRenderable;
  }>;
  size?: number;
  thickness?: number;
  accent?: string;
  label?: JSXRenderable;
  value?: JSXRenderable;
  /** Optional custom image URL rendered inside the donut hole. */
  centerImage?: string;
  /** Optional custom icon node rendered inside the donut hole. */
  icon?: JSXRenderable;
}

export interface CalloutProps extends ComponentProps {
  title?: JSXRenderable;
  message?: JSXRenderable;
  children?: JSXRenderable;
  tone?: "info" | "success" | "warning" | "danger";
  accent?: string;
}

export interface TimelineItemProps extends ComponentProps {
  title: JSXRenderable;
  description?: JSXRenderable;
  time?: JSXRenderable;
  badge?: JSXRenderable;
  accent?: string;
}

export interface TimelineProps extends ComponentProps {
  items?: ReadonlyArray<TimelineItemProps>;
  children?: JSXRenderable;
}

export interface StepTrackerProps extends ComponentProps {
  steps: ReadonlyArray<{
    readonly label: JSXRenderable;
    readonly subtitle?: JSXRenderable;
    readonly status?: "done" | "active" | "pending";
  }>;
  current?: number;
  accent?: string;
}

export interface ComparisonBarProps extends ComponentProps {
  leftLabel: JSXRenderable;
  leftValue: number;
  leftText?: JSXRenderable;
  rightLabel: JSXRenderable;
  rightValue: number;
  rightText?: JSXRenderable;
  leftAccent?: string;
  rightAccent?: string;
}

export interface StatusGridProps extends ComponentProps {
  items: ReadonlyArray<{
    readonly label: JSXRenderable;
    readonly value: JSXRenderable;
    readonly status?: "ok" | "warn" | "crit" | "muted";
    readonly accent?: string;
  }>;
  columns?: number;
}

export interface HeatmapGridProps extends ComponentProps {
  values: readonly number[];
  columns?: number;
  cellSize?: number;
  accent?: string;
}
