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
  canvas: "#e2e7f0",
  card: "#ffffff",
  surface: "#f8f9fb",
  border: "rgba(15,23,42,0.08)",
  text: "#111111",
  textSecondary: "#334155",
  textMuted: "#a1a1aa",
  onAccent: "#ffffff",
  barTrack: "rgba(15,23,42,0.07)",
  barWarn: "#f59e0b",
  barCrit: "#ef4444",
  accentCpu: "#10b981",
  accentMem: "#3b82f6",
  accentDisk: "#8b5cf6",
  accentSwap: "#ec4899",
  accentRank: "#d97706",
  divider: "rgba(0,0,0,0.06)",
  shadowLg: "0 20px 48px -12px rgba(15,23,42,0.14), 0 4px 14px -2px rgba(15,23,42,0.05)",
  shadowMd: "0 6px 18px -4px rgba(15,23,42,0.08), 0 1px 3px rgba(15,23,42,0.04)",
  shadowSm: "0 2px 8px rgba(15,23,42,0.06)",
  shadowFloor: "rgba(15,23,42,0.06)",
} as const;

export const DARK_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#0f172a",
  card: "#161f32",
  surface: "#1e293b",
  border: "rgba(148,163,184,0.16)",
  text: "#f8fafc",
  textSecondary: "#cbd5e1",
  textMuted: "#94a3b8",
  onAccent: "#ffffff",
  barTrack: "rgba(148,163,184,0.16)",
  barWarn: "#fbbf24",
  barCrit: "#f87171",
  accentCpu: "#34d399",
  accentMem: "#60a5fa",
  accentDisk: "#a78bfa",
  accentSwap: "#f472b6",
  accentRank: "#fbbf24",
  divider: "rgba(148,163,184,0.14)",
  shadowLg: "0 24px 56px -12px rgba(0,0,0,0.55), 0 4px 16px rgba(0,0,0,0.32)",
  shadowMd: "0 8px 22px -4px rgba(0,0,0,0.38)",
  shadowSm: "0 1px 3px rgba(0,0,0,0.28)",
  shadowFloor: "rgba(0,0,0,0.32)",
} as const;

export const AURORA_LIGHT_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#f0eee9",
  card: "#fffdf9",
  surface: "#f7f5f0",
  border: "rgba(28,37,41,0.05)",
  text: "#0f172a",
  textSecondary: "#27343a",
  textMuted: "#647176",
  onAccent: "#ffffff",
  barTrack: "rgba(28,37,41,0.08)",
  barWarn: "#f59e0b",
  barCrit: "#ec4899",
  accentCpu: "#0f766e",
  accentMem: "#06b6d4",
  accentDisk: "#6366f1",
  accentSwap: "#ec4899",
  accentRank: "#f59e0b",
  divider: "rgba(28,37,41,0.05)",
  shadowLg: "0 18px 42px -16px rgba(30,41,59,0.14)",
  shadowMd: "0 6px 18px -4px rgba(30,41,59,0.08)",
  shadowSm: "0 2px 8px rgba(30,41,59,0.05)",
  shadowFloor: "rgba(30,41,59,0.06)",
} as const;

export const AURORA_DARK_CARD_THEME: { readonly [K in keyof typeof DEFAULT_CARD_THEME]: string } = {
  canvas: "#0d1317",
  card: "#131e23",
  surface: "#19272d",
  border: "rgba(255,255,255,0.06)",
  text: "#f8fafc",
  textSecondary: "#e7e2d7",
  textMuted: "#94a3b8",
  onAccent: "#ffffff",
  barTrack: "rgba(255,255,255,0.09)",
  barWarn: "#fbbf24",
  barCrit: "#f472b6",
  accentCpu: "#34d399",
  accentMem: "#22d3ee",
  accentDisk: "#a78bfa",
  accentSwap: "#f472b6",
  accentRank: "#fbbf24",
  divider: "rgba(255,255,255,0.05)",
  shadowLg: "0 20px 44px -16px rgba(0,0,0,0.58)",
  shadowMd: "0 8px 22px -4px rgba(0,0,0,0.42)",
  shadowSm: "0 2px 8px rgba(0,0,0,0.28)",
  shadowFloor: "rgba(0,0,0,0.36)",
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
    cardWidth: 540,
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
};

export const AURORA_LIGHT_THEME: ComponentTheme = {
  ...DEFAULT_THEME,
  palette: AURORA_LIGHT_CARD_THEME,
  radii: { card: 18, surface: 14, bar: 999, chart: 4 },
};

export const AURORA_DARK_THEME: ComponentTheme = {
  ...DARK_THEME,
  palette: AURORA_DARK_CARD_THEME,
  radii: { card: 18, surface: 14, bar: 999, chart: 4 },
};

export interface CardThemeOptions {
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

/**
 * Create a cohesive C-end / white-label card theme from a single brand accent color and mode.
 * Works out of the box with `<ThemeProvider theme={createCardTheme({ accent: '#0d9488' })}>`.
 */
export function createCardTheme(options: CardThemeOptions = {}): ComponentTheme {
  const mode = options.mode ?? "light";
  const base =
    mode === "aurora"
      ? AURORA_LIGHT_THEME
      : mode === "aurora-dark"
      ? AURORA_DARK_THEME
      : mode === "dark"
      ? DARK_THEME
      : DEFAULT_THEME;
  const validAccent = options.accent && HEX_COLOR.test(options.accent.trim())
    ? options.accent.trim()
    : undefined;
  const paletteOverride = validAccent
    ? {
        ...(mode === "light" ? { text: "#0f172a", textMuted: "#64748b" } : {}),
        accentMem: validAccent,
        canvas:
          mode === "aurora-dark"
            ? mixHex("#0d1317", validAccent, 0.12)
            : mode === "aurora"
            ? mixHex("#f0eee9", validAccent, 0.08)
            : mode === "dark"
            ? mixHex("#0f172a", validAccent, 0.14)
            : mixHex("#eef1f6", validAccent, 0.10),
      }
    : mode === "light"
    ? { text: "#0f172a", textMuted: "#64748b" }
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
