import {
  isJsxElement,
  jsx,
  type JSXElement,
  type JSXProps,
  type JSXNode,
  type JSXRenderable,
  type JSXStyle,
} from "@zhin.js/jsx";
import { mergeStyles } from "./styles.js";

export const DEFAULT_CARD_THEME = {
  canvas: "#eae8f3",
  card: "rgba(255,255,255,0.3)",
  surface: "rgba(255,255,255,0.42)",
  border: "rgba(15,23,42,0.08)",
  text: "#0f172a",
  textSecondary: "#1e293b",
  textMuted: "#5b6875",
  onAccent: "#ffffff",
  barTrack: "rgba(15,23,42,0.07)",
  barWarn: "#f59e0b",
  barCrit: "#ec4899",
  accentCpu: "#0f766e",
  accentMem: "#06b6d4",
  accentDisk: "#6366f1",
  accentSwap: "#ec4899",
  accentRank: "#f59e0b",
  divider: "rgba(15,23,42,0.07)",
  shadowLg: "0 24px 56px -14px rgba(99,102,241,0.18), 0 12px 28px -10px rgba(236,72,153,0.12), 0 4px 12px -2px rgba(15,23,42,0.06), inset 0 1px 0 rgba(255,255,255,0.75)",
  shadowMd: "0 12px 28px -8px rgba(99,102,241,0.12), 0 4px 12px -4px rgba(15,23,42,0.06), inset 0 1px 0 rgba(255,255,255,0.65)",
  shadowSm: "0 2px 8px rgba(15,23,42,0.06), 0 6px 16px -6px rgba(99,102,241,0.10), inset 0 1px 0 rgba(255,255,255,0.6)",
  shadowFloor: "rgba(30,41,59,0.06)",
} as const;

export const DARK_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#0c1219",
  card: "rgba(19,30,39,0.3)",
  surface: "rgba(255,255,255,0.07)",
  border: "rgba(255,255,255,0.12)",
  text: "#f8fafc",
  textSecondary: "#e2e8f0",
  textMuted: "#94a3b8",
  onAccent: "#ffffff",
  barTrack: "rgba(255,255,255,0.10)",
  barWarn: "#fbbf24",
  barCrit: "#f472b6",
  accentCpu: "#34d399",
  accentMem: "#22d3ee",
  accentDisk: "#a78bfa",
  accentSwap: "#f472b6",
  accentRank: "#fbbf24",
  divider: "rgba(255,255,255,0.08)",
  shadowLg: "0 26px 60px -14px rgba(0,0,0,0.65), 0 12px 32px -12px rgba(34,211,238,0.16), inset 0 1px 0 rgba(255,255,255,0.18)",
  shadowMd: "0 12px 28px -8px rgba(0,0,0,0.48), 0 4px 16px -6px rgba(167,139,250,0.14), inset 0 1px 0 rgba(255,255,255,0.14)",
  shadowSm: "0 4px 12px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.10)",
  shadowFloor: "rgba(0,0,0,0.36)",
} as const;

export const AURORA_LIGHT_CARD_THEME = DEFAULT_CARD_THEME;

export const AURORA_DARK_CARD_THEME = DARK_CARD_THEME;

/** Spatial Liquid Glass — crisp glacial mist, high-translucency specular glass, vivid azure/indigo accents. */
export const LIQUID_GLASS_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#e4eefb",
  card: "linear-gradient(148deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.34) 48%, rgba(224,242,254,0.44) 100%)",
  surface: "rgba(255,255,255,0.56)",
  border: "rgba(255,255,255,0.82)",
  text: "#0b1526",
  textSecondary: "#1e2f47",
  textMuted: "#546782",
  onAccent: "#ffffff",
  barTrack: "rgba(15,23,42,0.08)",
  barWarn: "#d97706",
  barCrit: "#e11d48",
  accentCpu: "#059669",
  accentMem: "#0284c7",
  accentDisk: "#4f46e5",
  accentSwap: "#db2777",
  accentRank: "#d97706",
  divider: "rgba(15,23,42,0.08)",
  shadowLg: "0 28px 64px -16px rgba(14,116,144,0.22), 0 12px 28px -10px rgba(79,70,229,0.14), 0 2px 6px rgba(15,23,42,0.05), inset 0 1.5px 0 rgba(255,255,255,0.92)",
  shadowMd: "0 12px 28px -8px rgba(14,116,144,0.14), 0 4px 12px -4px rgba(15,23,42,0.06), inset 0 1px 0 rgba(255,255,255,0.85)",
  shadowSm: "0 4px 14px -4px rgba(14,116,144,0.12), 0 1px 3px rgba(15,23,42,0.05), inset 0 1px 0 rgba(255,255,255,0.82)",
  shadowFloor: "rgba(15,23,42,0.06)",
} as const;

/** Cyber Neon — deep midnight indigo obsidian with luminous cyan, violet and magenta telemetry accents. */
export const CYBER_NEON_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#080b18",
  card: "linear-gradient(155deg, rgba(19,25,48,0.78) 0%, rgba(12,16,34,0.72) 100%)",
  surface: "rgba(255,255,255,0.055)",
  border: "rgba(56,189,248,0.24)",
  text: "#f8fafc",
  textSecondary: "#dbeafe",
  textMuted: "#8ea0c0",
  onAccent: "#06101c",
  barTrack: "rgba(148,163,184,0.16)",
  barWarn: "#facc15",
  barCrit: "#fb7185",
  accentCpu: "#2dd4bf",
  accentMem: "#38bdf8",
  accentDisk: "#c084fc",
  accentSwap: "#f472b6",
  accentRank: "#fbbf24",
  divider: "rgba(148,163,184,0.14)",
  shadowLg: "0 28px 64px -14px rgba(0,0,0,0.78), 0 0 36px -8px rgba(56,189,248,0.24), inset 0 1px 0 rgba(186,230,253,0.22)",
  shadowMd: "0 14px 32px -8px rgba(0,0,0,0.58), 0 0 20px -6px rgba(192,132,252,0.18), inset 0 1px 0 rgba(186,230,253,0.14)",
  shadowSm: "0 6px 16px -4px rgba(0,0,0,0.45), inset 0 1px 0 rgba(186,230,253,0.10)",
  shadowFloor: "rgba(0,0,0,0.45)",
} as const;

/** Editorial Paper — warm alabaster stationery, hairline ink borders, refined ochre/forest/cobalt print ink. */
export const EDITORIAL_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#f3efe6",
  card: "#fffdf9",
  surface: "#f8f4ec",
  border: "rgba(28,25,23,0.12)",
  text: "#1c1917",
  textSecondary: "#292524",
  textMuted: "#78716c",
  onAccent: "#fffdf9",
  barTrack: "rgba(28,25,23,0.08)",
  barWarn: "#d97706",
  barCrit: "#be123c",
  accentCpu: "#15803d",
  accentMem: "#1d4ed8",
  accentDisk: "#7c3aed",
  accentSwap: "#b45309",
  accentRank: "#b45309",
  divider: "rgba(28,25,23,0.10)",
  shadowLg: "0 18px 40px -14px rgba(28,25,23,0.12), 0 4px 12px -4px rgba(28,25,23,0.06)",
  shadowMd: "0 8px 20px -6px rgba(28,25,23,0.08), 0 2px 6px -2px rgba(28,25,23,0.04)",
  shadowSm: "0 2px 6px -1px rgba(28,25,23,0.05)",
  shadowFloor: "rgba(28,25,23,0.05)",
} as const;

/** Sakura Glass — dreamy petal-rose & warm peach translucent frosted glass for lively C-end communities. */
export const SAKURA_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#fcecf3",
  card: "linear-gradient(150deg, rgba(255,255,255,0.66) 0%, rgba(255,245,248,0.44) 100%)",
  surface: "rgba(255,255,255,0.58)",
  border: "rgba(255,255,255,0.82)",
  text: "#2b1322",
  textSecondary: "#4a2038",
  textMuted: "#865872",
  onAccent: "#ffffff",
  barTrack: "rgba(157,23,77,0.08)",
  barWarn: "#d97706",
  barCrit: "#e11d48",
  accentCpu: "#0d9488",
  accentMem: "#ec4899",
  accentDisk: "#9333ea",
  accentSwap: "#f97316",
  accentRank: "#db2777",
  divider: "rgba(157,23,77,0.08)",
  shadowLg: "0 26px 58px -14px rgba(219,39,119,0.18), 0 10px 26px -10px rgba(147,51,234,0.12), inset 0 1.5px 0 rgba(255,255,255,0.9)",
  shadowMd: "0 12px 28px -8px rgba(219,39,119,0.12), 0 4px 12px -4px rgba(43,19,34,0.05), inset 0 1px 0 rgba(255,255,255,0.82)",
  shadowSm: "0 4px 12px -4px rgba(219,39,119,0.10), inset 0 1px 0 rgba(255,255,255,0.78)",
  shadowFloor: "rgba(157,23,77,0.06)",
} as const;

export type ComponentName =
  | "CardCanvas"
  | "Card"
  | "Surface"
  | "CardHeader"
  | "CardFooter"
  | "Row"
  | "Col"
  | "Divider"
  | "Section"
  | "KvRow"
  | "KvTable"
  | "KvGrid"
  | "UsageBar"
  | "MetricBlock"
  | "DualSection"
  | "StatChip"
  | "BarRow"
  | "BarChart"
  | "RadarChart"
  | "Sparkline"
  | "TopicItem"
  | "QuoteCard"
  | "ProfileRow"
  | "Badge"
  | "EmptyState"
  | "Table"
  | "TableRow"
  | "TableCell"
  | "Checkbox"
  | "Radio"
  | "Switch"
  | "Button"
  | "List"
  | "ListItem"
  | "MarkdownView"
  | "CodeBlock"
  | "DonutChart"
  | "Callout"
  | "Timeline"
  | "TimelineItem"
  | "StepTracker"
  | "ComparisonBar"
  | "StatusGrid"
  | "HeatmapGrid";

/** Content remains JSX; design tokens are intentionally CSS values or numbers. */
export interface ComponentTheme {
  readonly palette: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string };
  readonly typography: {
    readonly fontFamily: string;
    readonly lineHeight: number;
    readonly sizes: {
      readonly tiny: number;
      readonly caption: number;
      readonly small: number;
      readonly body: number;
      readonly title: number;
      readonly metric: number;
    };
    readonly weights: {
      readonly normal: number;
      readonly strong: number;
      readonly heading: number;
    };
  };
  readonly radii: {
    readonly card: string | number;
    readonly surface: string | number;
    readonly bar: string | number;
    readonly chart: string | number;
  };
  readonly code: {
    readonly theme: string;
    readonly fontFamily: string;
    readonly fontSize: number;
  };
  readonly border: { readonly width: string | number; readonly style: string };
  readonly spacing: {
    readonly scale: number;
    readonly xs: number;
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
    readonly xl: number;
    readonly canvasPadding?: string;
    readonly cardPadding?: string;
    readonly sectionGap?: number;
    readonly rowGap: number;
  };
  readonly layout: {
    readonly cardWidth: number;
    readonly labelWidth: number;
    readonly compactLabelWidth: number;
    readonly progressHeight: number;
    readonly barChartHeight: number;
    readonly radarSize: number;
    readonly sparklineWidth: number;
    readonly sparklineHeight: number;
  };
  readonly text: {
    readonly unavailable: JSXRenderable;
    readonly emptyState: JSXRenderable;
    readonly rankSeparator: JSXRenderable;
    readonly quoteOpen: JSXRenderable;
    readonly quoteClose: JSXRenderable;
    readonly reasonSeparator: JSXRenderable;
    readonly indexPrefix: JSXRenderable;
    readonly listMarker: JSXRenderable;
    readonly codeTitle: JSXRenderable;
    readonly chartTicks: readonly [JSXRenderable, JSXRenderable, JSXRenderable];
  };
  /** Optional white-label brand metadata (used by Card accent strip & CardFooter). */
  readonly brand?: {
    readonly name?: string;
    readonly tagline?: string;
    readonly accent?: string;
  };
  /** Optional surface finish metadata for multi-theme card skins (frosted glass, editorial paper, neon, etc.). */
  readonly surface?: {
    readonly canvasBg?: string;
    readonly frosted?: boolean;
    readonly cardBlur?: number;
    readonly surfaceBlur?: number;
    readonly cardBorder?: string;
    readonly surfaceBorder?: string;
    readonly headerBg?: string;
    readonly headerBorder?: string;
    readonly headerHairline?: string;
    readonly avatarRing?: string;
    readonly footerBg?: string;
    readonly footerBorder?: string;
  };
  /** Global root defaults; a component's own layout remains authoritative. */
  readonly style: JSXStyle;
  /** Project-wide component root overrides, applied after component defaults. */
  readonly components: Readonly<Partial<Record<ComponentName, JSXStyle>>>;
}

export type ThemeOverrides = {
  readonly [K in keyof ComponentTheme]?: K extends "style" | "components"
    ? ComponentTheme[K]
    : K extends "text"
    ? Partial<ComponentTheme[K]>
    : K extends "brand" | "surface"
    ? Partial<NonNullable<ComponentTheme[K]>>
    : {
        readonly [P in keyof ComponentTheme[K]]?: ComponentTheme[K][P] extends object
          ? Partial<ComponentTheme[K][P]>
          : ComponentTheme[K][P];
      };
};

export interface DisplayOverrides {
  readonly marker?: JSXRenderable;
  readonly caption?: JSXRenderable;
  readonly title?: JSXRenderable;
  readonly subtitle?: JSXRenderable;
  readonly label?: JSXRenderable;
  readonly value?: JSXRenderable;
  readonly text?: JSXRenderable;
  readonly content?: JSXRenderable;
  readonly message?: JSXRenderable;
  readonly badge?: JSXRenderable;
  readonly reason?: JSXRenderable;
  readonly author?: JSXRenderable;
  readonly summary?: JSXRenderable;
  readonly name?: JSXRenderable;
}
export interface ComponentCustomization {
  readonly style?: JSXStyle;
  readonly text?: DisplayOverrides;
}
export interface ComponentProps {
  readonly custom?: ComponentCustomization;
}

export const DEFAULT_THEME: ComponentTheme = {
  palette: DEFAULT_CARD_THEME,
  typography: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif',
    lineHeight: 4 / 3,
    sizes: { tiny: 9, caption: 10, small: 11, body: 12, title: 20, metric: 24 },
    weights: { normal: 500, strong: 600, heading: 700 },
  },
  radii: { card: 20, surface: 12, bar: 999, chart: 4 },
  code: {
    theme: "github-light",
    fontFamily: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
    fontSize: 12,
  },
  border: { width: 1, style: "solid" },
  spacing: {
    scale: 1,
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    rowGap: 0,
  },
  layout: {
    cardWidth: 480,
    labelWidth: 88,
    compactLabelWidth: 56,
    progressHeight: 7,
    barChartHeight: 56,
    radarSize: 200,
    sparklineWidth: 120,
    sparklineHeight: 32,
  },
  text: {
    unavailable: "—",
    emptyState: "暂无数据",
    rankSeparator: ". ",
    quoteOpen: "「",
    quoteClose: "」",
    reasonSeparator: " · ",
    indexPrefix: "#",
    listMarker: "•",
    codeTitle: "代码",
    chartTicks: ["00:00", "12:00", "23:00"],
  },
  surface: {
    canvasBg:
      "radial-gradient(circle at 10% 8%, rgba(34,211,238,0.34), transparent 46%), radial-gradient(circle at 88% 14%, rgba(167,139,250,0.32), transparent 46%), radial-gradient(circle at 84% 88%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 14% 86%, rgba(251,191,36,0.22), transparent 46%), linear-gradient(155deg, #e0f7fa 0%, #ede9fe 52%, #fce7f3 100%)",
    frosted: undefined,
    cardBlur: undefined,
    surfaceBlur: undefined,
    cardBorder: undefined,
    surfaceBorder: undefined,
    headerBg:
      "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%), rgba(255,255,255,0.36)",
    headerBorder: "rgba(255,255,255,0.6)",
    headerHairline:
      "linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.42) 18%, rgba(129,140,248,0.42) 50%, rgba(244,114,182,0.38) 82%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, rgba(34,211,238,0.68) 0%, rgba(129,140,248,0.68) 38%, rgba(244,114,182,0.65) 72%, rgba(251,191,36,0.58) 100%)",
    footerBg:
      "linear-gradient(90deg, rgba(34,211,238,0.07) 0%, rgba(167,139,250,0.06) 50%, rgba(244,114,182,0.07) 100%), rgba(255,255,255,0.3)",
    footerBorder: "rgba(255,255,255,0.52)",
  },
  style: {},
  components: {},
};

export const DARK_THEME: ComponentTheme = {
  ...DEFAULT_THEME,
  palette: DARK_CARD_THEME,
  code: {
    ...DEFAULT_THEME.code,
    theme: "github-dark",
  },
  surface: {
    canvasBg:
      "radial-gradient(circle at 12% 10%, rgba(34,211,238,0.28), transparent 46%), radial-gradient(circle at 88% 16%, rgba(167,139,250,0.26), transparent 46%), radial-gradient(circle at 80% 88%, rgba(244,114,182,0.24), transparent 48%), radial-gradient(circle at 18% 85%, rgba(52,211,153,0.20), transparent 46%), linear-gradient(155deg, #0d1620 0%, #141428 52%, #181220 100%)",
    frosted: undefined,
    cardBlur: undefined,
    surfaceBlur: undefined,
    cardBorder: undefined,
    surfaceBorder: undefined,
    headerBg:
      "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%), rgba(255,255,255,0.07)",
    headerBorder: "rgba(255,255,255,0.14)",
    headerHairline:
      "linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.42) 18%, rgba(129,140,248,0.42) 50%, rgba(244,114,182,0.38) 82%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, rgba(34,211,238,0.68) 0%, rgba(129,140,248,0.68) 38%, rgba(244,114,182,0.65) 72%, rgba(251,191,36,0.58) 100%)",
    footerBg:
      "linear-gradient(90deg, rgba(34,211,238,0.08) 0%, rgba(167,139,250,0.07) 50%, rgba(244,114,182,0.08) 100%), rgba(255,255,255,0.05)",
    footerBorder: "rgba(255,255,255,0.12)",
  },
};

export const AURORA_LIGHT_THEME: ComponentTheme = DEFAULT_THEME;

export const AURORA_DARK_THEME: ComponentTheme = DARK_THEME;

export const LIQUID_GLASS_THEME: ComponentTheme = {
  ...DEFAULT_THEME,
  palette: LIQUID_GLASS_CARD_THEME,
  radii: { card: 24, surface: 14, bar: 999, chart: 6 },
  surface: {
    canvasBg:
      "radial-gradient(circle at 12% 10%, rgba(56,189,248,0.34), transparent 46%), radial-gradient(circle at 86% 12%, rgba(129,140,248,0.28), transparent 46%), radial-gradient(circle at 78% 88%, rgba(45,212,191,0.24), transparent 48%), radial-gradient(circle at 18% 86%, rgba(196,181,253,0.26), transparent 46%), linear-gradient(150deg, #dff4ff 0%, #eef2ff 52%, #e6faf6 100%)",
    frosted: true,
    cardBlur: 24,
    surfaceBlur: 14,
    cardBorder: "rgba(255,255,255,0.82)",
    surfaceBorder: "rgba(255,255,255,0.78)",
    headerBg:
      "linear-gradient(135deg, rgba(255,255,255,0.72) 0%, rgba(224,242,254,0.48) 54%, rgba(238,242,255,0.52) 100%)",
    headerBorder: "rgba(255,255,255,0.86)",
    headerHairline:
      "linear-gradient(90deg, transparent 0%, rgba(56,189,248,0.55) 25%, rgba(99,102,241,0.50) 58%, rgba(45,212,191,0.48) 85%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, #38bdf8 0%, #6366f1 55%, #2dd4bf 100%)",
    footerBg:
      "linear-gradient(90deg, rgba(56,189,248,0.10) 0%, rgba(99,102,241,0.08) 55%, rgba(45,212,191,0.10) 100%), rgba(255,255,255,0.52)",
    footerBorder: "rgba(255,255,255,0.76)",
  },
};

export const CYBER_NEON_THEME: ComponentTheme = {
  ...DARK_THEME,
  palette: CYBER_NEON_CARD_THEME,
  radii: { card: 20, surface: 12, bar: 999, chart: 4 },
  surface: {
    canvasBg:
      "radial-gradient(circle at 14% 12%, rgba(56,189,248,0.26), transparent 44%), radial-gradient(circle at 86% 16%, rgba(168,85,247,0.28), transparent 46%), radial-gradient(circle at 80% 88%, rgba(244,63,94,0.22), transparent 48%), radial-gradient(circle at 16% 84%, rgba(45,212,191,0.18), transparent 44%), linear-gradient(160deg, #060914 0%, #0d1126 52%, #130b22 100%)",
    frosted: true,
    cardBlur: 20,
    surfaceBlur: 12,
    cardBorder: "rgba(56,189,248,0.26)",
    surfaceBorder: "rgba(148,163,184,0.18)",
    headerBg:
      "radial-gradient(circle at 12% 20%, rgba(56,189,248,0.24), transparent 52%), radial-gradient(circle at 88% 18%, rgba(192,132,252,0.24), transparent 52%), rgba(15,23,42,0.62)",
    headerBorder: "rgba(56,189,248,0.32)",
    headerHairline:
      "linear-gradient(90deg, transparent 0%, rgba(56,189,248,0.75) 20%, rgba(192,132,252,0.72) 55%, rgba(244,114,182,0.68) 85%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, #22d3ee 0%, #a855f7 52%, #f43f5e 100%)",
    footerBg:
      "linear-gradient(90deg, rgba(56,189,248,0.10) 0%, rgba(168,85,247,0.10) 50%, rgba(244,63,94,0.10) 100%), rgba(15,23,42,0.52)",
    footerBorder: "rgba(56,189,248,0.20)",
  },
};

export const EDITORIAL_THEME: ComponentTheme = {
  ...DEFAULT_THEME,
  palette: EDITORIAL_CARD_THEME,
  radii: { card: 16, surface: 10, bar: 999, chart: 3 },
  surface: {
    canvasBg:
      "radial-gradient(circle at 14% 10%, rgba(217,119,6,0.08), transparent 48%), radial-gradient(circle at 88% 88%, rgba(21,128,61,0.06), transparent 48%), linear-gradient(160deg, #f6f2ea 0%, #ede7dc 100%)",
    frosted: false,
    cardBorder: "rgba(28,25,23,0.13)",
    surfaceBorder: "rgba(28,25,23,0.10)",
    headerBg: "linear-gradient(180deg, #faf6ee 0%, #f5efe3 100%)",
    headerBorder: "rgba(28,25,23,0.12)",
    headerHairline:
      "linear-gradient(90deg, rgba(180,83,9,0.55) 0%, rgba(21,128,61,0.45) 55%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, #b45309 0%, #d97706 50%, #15803d 100%)",
    footerBg: "#f8f4ec",
    footerBorder: "rgba(28,25,23,0.10)",
  },
};

export const SAKURA_THEME: ComponentTheme = {
  ...DEFAULT_THEME,
  palette: SAKURA_CARD_THEME,
  radii: { card: 24, surface: 14, bar: 999, chart: 6 },
  surface: {
    canvasBg:
      "radial-gradient(circle at 12% 10%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 88% 14%, rgba(251,146,60,0.24), transparent 48%), radial-gradient(circle at 82% 88%, rgba(192,132,252,0.26), transparent 48%), radial-gradient(circle at 16% 86%, rgba(253,164,175,0.28), transparent 46%), linear-gradient(155deg, #fff1f5 0%, #fdf2f8 50%, #fff7ed 100%)",
    frosted: true,
    cardBlur: 20,
    surfaceBlur: 12,
    cardBorder: "rgba(255,255,255,0.82)",
    surfaceBorder: "rgba(255,255,255,0.78)",
    headerBg:
      "radial-gradient(circle at 10% 18%, rgba(244,114,182,0.20), transparent 52%), radial-gradient(circle at 90% 22%, rgba(251,146,60,0.18), transparent 50%), rgba(255,255,255,0.52)",
    headerBorder: "rgba(255,255,255,0.84)",
    headerHairline:
      "linear-gradient(90deg, transparent 0%, rgba(244,114,182,0.55) 22%, rgba(251,146,60,0.50) 56%, rgba(192,132,252,0.48) 84%, transparent 100%)",
    avatarRing:
      "linear-gradient(135deg, #f472b6 0%, #fb923c 52%, #c084fc 100%)",
    footerBg:
      "linear-gradient(90deg, rgba(244,114,182,0.10) 0%, rgba(251,146,60,0.08) 55%, rgba(192,132,252,0.09) 100%), rgba(255,255,255,0.50)",
    footerBorder: "rgba(255,255,255,0.76)",
  },
};

export type CardSkinName =
  | "aurora"
  | "aurora-dark"
  | "liquid-glass"
  | "cyber-neon"
  | "editorial"
  | "sakura";

export const CARD_SKINS: Readonly<Record<CardSkinName, ComponentTheme>> = {
  aurora: AURORA_LIGHT_THEME,
  "aurora-dark": AURORA_DARK_THEME,
  "liquid-glass": LIQUID_GLASS_THEME,
  "cyber-neon": CYBER_NEON_THEME,
  editorial: EDITORIAL_THEME,
  sakura: SAKURA_THEME,
};

export interface CardThemeOptions {
  /** Named C-end card skin preset. Takes precedence over `mode` when provided. */
  readonly skin?: CardSkinName;
  /** Color mode: `"light"` (default), `"dark"`, `"aurora"` (pastel cyber-neon light), or `"aurora-dark"`. */
  readonly mode?: "light" | "dark" | "aurora" | "aurora-dark";
  /** Brand primary accent color (6-digit hex, e.g. `"#2563eb"` or `"#0d9488"`). */
  readonly accent?: string;
  /** Optional brand display name shown in `CardFooter` when omitted locally. */
  readonly brandName?: string;
  /** Optional brand tagline shown on the right of `CardFooter`. */
  readonly brandTagline?: string;
  /** Additional fine-grained theme overrides merged on top. */
  readonly overrides?: ThemeOverrides;
}

const HEX_COLOR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

function parseHex(hex: string): [number, number, number] {
  const short = hex.slice(1);
  const raw = short.length === 3
    ? [...short].map((digit) => digit + digit).join("")
    : short;
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

function mixHex(baseHex: string, tintHex: string, weight: number): string {
  const [br, bg, bb] = parseHex(baseHex);
  const [tr, tg, tb] = parseHex(tintHex);
  const mix = (a: number, b: number) => Math.round(a * (1 - weight) + b * weight).toString(16).padStart(2, "0");
  return `#${mix(br, tr)}${mix(bg, tg)}${mix(bb, tb)}`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Create a cohesive C-end / white-label card theme from a single brand accent color and mode.
 * Works out of the box with `<ThemeProvider theme={createCardTheme({ accent: '#0d9488' })}>`.
 */
export function createCardTheme(options: CardThemeOptions = {}): ComponentTheme {
  const skinTheme = options.skin ? CARD_SKINS[options.skin] : undefined;
  const mode = options.mode ?? "light";
  const isDark = skinTheme
    ? skinTheme.code.theme.includes("dark")
    : mode === "dark" || mode === "aurora-dark";
  const base = skinTheme ?? (isDark ? DARK_THEME : DEFAULT_THEME);
  const validAccent = options.accent && HEX_COLOR.test(options.accent.trim())
    ? options.accent.trim()
    : undefined;
  const paletteOverride = validAccent
    ? {
        accentMem: validAccent,
        onAccent: relativeLuminance(validAccent) > 0.35 ? "#06101c" : "#ffffff",
        ...(skinTheme
          ? {}
          : {
              canvas: isDark
                ? mixHex("#0d1317", validAccent, 0.12)
                : mixHex("#f0eee9", validAccent, 0.08),
            }),
      }
    : undefined;
  const brand =
    validAccent || options.brandName || options.brandTagline
      ? {
          ...(options.brandName ? { name: options.brandName } : {}),
          ...(options.brandTagline ? { tagline: options.brandTagline } : {}),
          ...(validAccent ? { accent: validAccent } : {}),
        }
      : undefined;
  const themed = mergeTheme(base, {
    ...(paletteOverride ? { palette: paletteOverride } : {}),
    ...(brand ? { brand } : {}),
  });
  return options.overrides ? mergeTheme(themed, options.overrides) : themed;
}

/** Private symbols carry a tree's scope and never become HTML attributes. */
const themeContext = Symbol("zhin.components.theme");
const scopedNode = Symbol("zhin.components.scoped-node");
interface ScopeRecord {
  readonly source: JSXElement;
}

/** Internal composition uses the original type without evaluating lazy children. */
export function sourceElementType(node: JSXElement): JSXElement["type"] {
  return (
    (node.props as { [scopedNode]?: ScopeRecord })[scopedNode]?.source.type ?? node.type
  );
}

/** Keep intentional composition edits when a nested provider resets the scope. */
export function cloneSourceElement(node: JSXElement, updates: JSXProps): JSXElement {
  const scope = (node.props as { [scopedNode]?: ScopeRecord })[scopedNode];
  return jsx(node.type, {
    ...node.props,
    ...updates,
    ...(scope ? { [scopedNode]: {
      source: jsx(scope.source.type, { ...scope.source.props, ...updates }),
    } } : {}),
  });
}

export function themeOf(props: object): ComponentTheme {
  return (
    (props as { [themeContext]?: ComponentTheme })[themeContext] ??
    DEFAULT_THEME
  );
}

export function mergeTheme(
  parent: ComponentTheme,
  override: ThemeOverrides = {}
): ComponentTheme {
  return {
    palette: { ...parent.palette, ...override.palette },
    typography: {
      ...parent.typography,
      ...override.typography,
      sizes: { ...parent.typography.sizes, ...override.typography?.sizes },
      weights: {
        ...parent.typography.weights,
        ...override.typography?.weights,
      },
    },
    radii: { ...parent.radii, ...override.radii },
    code: { ...parent.code, ...override.code },
    border: { ...parent.border, ...override.border },
    spacing: { ...parent.spacing, ...override.spacing },
    layout: { ...parent.layout, ...override.layout },
    text: { ...parent.text, ...override.text },
    ...(parent.brand || override.brand
      ? { brand: { ...parent.brand, ...override.brand } }
      : {}),
    ...(parent.surface || override.surface
      ? {
          surface: {
            ...parent.surface,
            ...(override.palette?.canvas !== undefined && !override.surface?.canvasBg
              ? { canvasBg: undefined }
              : {}),
            ...override.surface,
          },
        }
      : {}),
    style: mergeStyles(parent.style, override.style),
    components: Object.fromEntries(
      [
        ...new Set([
          ...Object.keys(parent.components),
          ...Object.keys(override.components ?? {}),
        ]),
      ].map((name) => [
        name,
        mergeStyles(
          parent.components[name as ComponentName],
          override.components?.[name as ComponentName]
        ),
      ])
    ),
  };
}

/** Local display overrides do not coerce nodes, including null, false or zero. */
export function displayProps<P extends ComponentProps>(props: P): P {
  return props.custom?.text ? { ...props, ...props.custom.text } : props;
}

export interface ThemeProviderProps {
  readonly theme?: ThemeOverrides;
  readonly children?: JSXRenderable;
}

/** Pure tree scope: no mutable current theme, async context or React dependency. */
export function ThemeProvider(props: ThemeProviderProps): JSXRenderable {
  const theme = mergeTheme(themeOf(props), props.theme);
  if (!Number.isFinite(theme.spacing.scale) || theme.spacing.scale < 0)
    throw new RangeError("Theme spacing.scale must be finite and non-negative");
  return scopeTree(props.children, theme, true);
}

function scopeTree(
  node: JSXRenderable,
  theme: ComponentTheme,
  reset = false,
  ancestors: ReadonlySet<object> = new Set(),
  initialDepth = 0
): JSXRenderable {
  const path = new Set<object>(ancestors);
  const visit = (
    value: JSXRenderable,
    depth: number
  ): JSXRenderable => {
    if (depth > 100)
      throw new RangeError("Theme tree exceeds maximum depth 100");
    if (value == null || typeof value !== "object") return value;
    if (path.has(value)) throw new TypeError("Circular JSX theme tree");
    path.add(value);
    try {
      if (Array.isArray(value))
        return value.map((child) => visit(child, depth + 1));
      if (isJsxElement(value)) {
        const marker = (value.props as { [scopedNode]?: ScopeRecord })[
          scopedNode
        ];
        if (marker && !reset) return value;
        const source = marker?.source ?? value;
        const { type, props } = source;
        if (type === ThemeProvider) {
          // Nested providers receive raw children so their overrides inherit the parent.
          return jsx(ThemeProvider, {
            ...props,
            [themeContext]: theme,
            [scopedNode]: { source },
          });
        }
        const scopedProps = {
          ...props,
          [themeContext]: theme,
          [scopedNode]: { source },
          children: visit(props.children, depth + 1),
        };
        if (typeof type === "function") {
          const ancestry = new Set(path);
          return jsx(
            (input) =>
              scopeTree(type(input), theme, false, ancestry, depth + 1),
            scopedProps
          );
        }
        return jsx(type, scopedProps);
      }
      if ("then" in value && typeof value.then === "function") {
        // Keep source ancestors through async resolution, without Promise assimilation.
        const ancestry = new Set(path);
        // Preserve Promise-like props: a custom component may await its children.
        // Resolve into a box first, then apply scope/cycle checks before allowing
        // Promise machinery to assimilate another thenable.
        const scoped: PromiseLike<JSXNode> = {
          then<TResult1 = JSXNode, TResult2 = never>(
            fulfilled?: ((node: JSXNode) => TResult1 | PromiseLike<TResult1>) | null,
            rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
          ): PromiseLike<TResult1 | TResult2> {
            return new Promise<{ node: JSXRenderable }>((resolve, reject) => {
              value.then((node) => resolve({ node }), reject);
            }).then(({ node }) => ({
              child: scopeTree(node, theme, reset, ancestry, depth + 1),
            })).then(({ child }) =>
              fulfilled ? fulfilled(child as JSXNode) : child as TResult1,
              rejected
            );
          },
        };
        return scoped;
      }
      throw new TypeError("Unsupported JSX theme child");
    } finally {
      path.delete(value);
    }
  };
  return visit(node, initialDepth);
}
