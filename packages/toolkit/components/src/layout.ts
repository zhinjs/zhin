import { jsx, type JSXRenderable, type JSXElement } from "@zhin.js/jsx";
import { themeOf, displayProps, DEFAULT_CARD_THEME, DARK_CARD_THEME } from "./theme.js";
import { cssLength, customizeRoot, themedDiv, themedColumn } from "./styles.js";
import { tint } from "./utilities.js";
import type {
  CardCanvasProps,
  CardProps,
  SurfaceProps,
  CardHeaderProps,
  CardFooterProps,
  RowProps,
  ColProps,
  DividerProps,
  SectionProps,
  DualSectionProps,
} from "./props.js";
import { KvTable } from "./display.js";

export function CardCanvas(props: CardCanvasProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    children,
    width = theme.layout.cardWidth,
    backgroundColor = T.canvas,
    padding = theme.spacing.canvasPadding ?? `${theme.spacing.lg}px`,
  } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  const useAuroraWash =
    props.backgroundColor === undefined &&
    (backgroundColor === DEFAULT_CARD_THEME.canvas ||
      backgroundColor === DARK_CARD_THEME.canvas);
  const isDarkCanvas = backgroundColor === DARK_CARD_THEME.canvas;
  const canvasBg =
    props.backgroundColor === undefined && theme.surface?.canvasBg
      ? theme.surface.canvasBg
      : useAuroraWash
      ? isDarkCanvas
        ? `radial-gradient(circle at 12% 10%, rgba(34,211,238,0.28), transparent 46%), radial-gradient(circle at 88% 16%, rgba(167,139,250,0.26), transparent 46%), radial-gradient(circle at 80% 88%, rgba(244,114,182,0.24), transparent 48%), radial-gradient(circle at 18% 85%, rgba(52,211,153,0.20), transparent 46%), linear-gradient(155deg, #0d1620 0%, #141428 52%, #181220 100%)`
        : `radial-gradient(circle at 10% 8%, rgba(34,211,238,0.34), transparent 46%), radial-gradient(circle at 88% 14%, rgba(167,139,250,0.32), transparent 46%), radial-gradient(circle at 84% 88%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 14% 86%, rgba(251,191,36,0.22), transparent 46%), linear-gradient(155deg, #e0f7fa 0%, #ede9fe 52%, #fce7f3 100%)`
      : backgroundColor;

  return customizeRoot(
    column(
      children,
      `width:${width}px;padding:${padding};background:${canvasBg};font-family:${theme.typography.fontFamily}`
    ),
    props,
    theme,
    "CardCanvas"
  );
}

export function Card(props: CardProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { children } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);
  const isFrosted =
    theme.surface?.frosted ??
    (T.card === DEFAULT_CARD_THEME.card || T.card === DARK_CARD_THEME.card);
  const isDark = theme.code.theme.includes("dark");
  const glassBorder =
    theme.surface?.cardBorder ??
    (isFrosted
      ? isDark
        ? "rgba(255,255,255,0.14)"
        : "rgba(255,255,255,0.58)"
      : T.border);
  const cardBlur = theme.surface?.cardBlur ?? 22;
  const backdrop = isFrosted
    ? `backdrop-filter:blur(${cardBlur}px) saturate(160%);-webkit-backdrop-filter:blur(${cardBlur}px) saturate(160%);`
    : "";

  return customizeRoot(
    column(
      children,
      `width:100%;padding:${
        theme.spacing.cardPadding ?? `${theme.spacing.xl}px`
      };background:${T.card};${backdrop}border:${cssLength(theme.border.width)} ${
        theme.border.style
      } ${glassBorder};border-radius:${cssLength(theme.radii.card)};box-shadow:${
        T.shadowLg
      };color:${T.textSecondary};font-family:${theme.typography.fontFamily};overflow:hidden`
    ),
    props,
    theme,
    "Card"
  );
}

export function Surface(props: SurfaceProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    children,
    shadow = "sm",
    padding = `${theme.spacing.sm}px ${theme.spacing.md}px`,
    style = "",
  } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);
  const isFrosted =
    theme.surface?.frosted ??
    (T.surface === DEFAULT_CARD_THEME.surface || T.surface === DARK_CARD_THEME.surface);
  const isDark = theme.code.theme.includes("dark");
  const glassBorder =
    theme.surface?.surfaceBorder ??
    (isFrosted
      ? isDark
        ? "rgba(255,255,255,0.12)"
        : "rgba(255,255,255,0.55)"
      : T.border);
  const surfaceBlur = theme.surface?.surfaceBlur ?? 12;
  const backdrop = isFrosted
    ? `backdrop-filter:blur(${surfaceBlur}px) saturate(140%);-webkit-backdrop-filter:blur(${surfaceBlur}px) saturate(140%);`
    : "";

  return customizeRoot(
    column(
      children,
      `background:${T.surface};${backdrop}border:${cssLength(theme.border.width)} ${
        theme.border.style
      } ${glassBorder};border-radius:${cssLength(
        theme.radii.surface
      )};box-shadow:${shadow === "md" ? T.shadowMd : T.shadowSm};${
        padding ? `padding:${padding};` : ""
      }${style}`
    ),
    props,
    theme,
    "Surface"
  );
}

const RAINBOW_GRADIENT = "linear-gradient(135deg, rgba(34,211,238,0.68) 0%, rgba(129,140,248,0.68) 38%, rgba(244,114,182,0.65) 72%, rgba(251,191,36,0.58) 100%)";
const AURORA_HAIRLINE = "linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.42) 18%, rgba(129,140,248,0.42) 50%, rgba(244,114,182,0.38) 82%, transparent 100%)";

export function CardHeader(props: CardHeaderProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const {
    title,
    subtitle,
    badge,
    avatar,
    avatarRing,
    variant = "aurora",
    statusDot,
    right,
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  const isAurora = variant === "aurora";
  const isDarkTheme = theme.code.theme.includes("dark");
  const useRainbowRing = (avatarRing ?? (isAurora ? "rainbow" : "accent")) === "rainbow";

  const avatarNode =
    avatar == null
      ? null
      : typeof avatar === "string"
      ? useRainbowRing
        ? div(
            `width:48px;height:48px;padding:2px;border-radius:14px;background:${theme.surface?.avatarRing ?? RAINBOW_GRADIENT};flex-shrink:0;display:flex;align-items:center;justify-content:center`,
            jsx("img", {
              src: avatar,
              alt: "",
              style: {
                width: "100%",
                height: "100%",
                borderRadius: 12,
                objectFit: "cover",
                display: "block",
                background: T.card,
              },
            })
          )
        : jsx("img", {
            src: avatar,
            alt: "",
            style: {
              width: 48,
              height: 48,
              borderRadius: "50%",
              objectFit: "cover",
              flexShrink: 0,
              border: `2px solid ${tint(theme.brand?.accent ?? T.accentMem, 0.55)}`,
            },
          })
      : div(`flex-shrink:0;display:flex;align-items:center`, avatar);

  const dotColor = typeof statusDot === "string" ? statusDot : statusDot ? T.accentCpu : undefined;
  const accent = dotColor ?? theme.brand?.accent ?? T.accentMem;
  const badgeNode =
    typeof badge === "string" || typeof badge === "number"
      ? div(
          `display:inline-flex;align-items:center;gap:${theme.spacing.xs}px;padding:${theme.spacing.xs}px ${theme.spacing.md}px;border-radius:999px;background:${
            isAurora && !isDarkTheme && theme.surface?.frosted !== false
              ? "rgba(255,255,255,0.82)"
              : tint(accent, 0.14)
          };border:1px solid ${tint(accent, 0.3)};color:${accent};font-size:${theme.typography.sizes.small}px;font-weight:${theme.typography.weights.strong};white-space:nowrap`,
          dotColor
            ? [
                div(`width:6px;height:6px;border-radius:50%;background:${dotColor};flex-shrink:0`),
                badge,
              ]
            : badge
        )
      : badge;

  const inlineBadge = right != null && badge != null;
  const titleRow = inlineBadge
    ? div(
        `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;flex-wrap:wrap`,
        [
          div(
            `font-size:${theme.typography.sizes.title}px;font-weight:${theme.typography.weights.heading};color:${T.text};letter-spacing:-0.03em`,
            title
          ),
          badgeNode,
        ]
      )
    : div(
        `font-size:${theme.typography.sizes.title}px;font-weight:${theme.typography.weights.heading};color:${T.text};letter-spacing:-0.03em`,
        title
      );

  const heading = column(
    [
      titleRow,
      subtitle != null
        ? div(
            `font-size:${theme.typography.sizes.small}px;color:${T.textMuted};letter-spacing:0.02em`,
            subtitle
          )
        : null,
    ],
    `flex:1;min-width:0;gap:${theme.spacing.xs}px`
  );
  const leftSide = avatarNode
    ? div(`display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.md}px;flex:1;min-width:0`, [
        avatarNode,
        heading,
      ])
    : heading;

  const rightNode = right ?? (!inlineBadge && badge != null ? badgeNode : null);
  const content =
    rightNode != null || avatarNode != null
      ? div(
          `display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:${theme.spacing.md}px`,
          [leftSide, rightNode]
        )
      : heading;

  if (isAurora) {
    const auroraBg =
      theme.surface?.headerBg ??
      (isDarkTheme
        ? "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%), rgba(255,255,255,0.07)"
        : "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%), rgba(255,255,255,0.36)");
    const headerBorder =
      theme.surface?.headerBorder ??
      (isDarkTheme ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.6)");
    const headerHairline = theme.surface?.headerHairline ?? AURORA_HAIRLINE;
    const isHeaderFrosted =
      theme.surface?.frosted ??
      (T.card === DEFAULT_CARD_THEME.card || T.card === DARK_CARD_THEME.card);
    const headerBlur = theme.surface?.surfaceBlur ?? 16;
    const headerBackdrop = isHeaderFrosted
      ? `backdrop-filter:blur(${headerBlur}px) saturate(150%);-webkit-backdrop-filter:blur(${headerBlur}px) saturate(150%);`
      : "";
    return customizeRoot(
      column(
        [
          div(`padding:${theme.spacing.lg}px ${theme.spacing.lg}px`, content),
          div(`height:1px;width:100%;background:${headerHairline}`),
        ],
        `background:${auroraBg};${headerBackdrop}border:1px solid ${headerBorder};border-radius:${cssLength(theme.radii.surface)};box-shadow:${T.shadowSm};margin:${theme.spacing.sm}px 0;overflow:hidden`
      ),
      props,
      theme,
      "CardHeader"
    );
  }

  return customizeRoot(
    rightNode != null || avatarNode != null
      ? div(
          `display:flex;flex-direction:row;align-items:center;justify-content:space-between;margin:${theme.spacing.sm}px 0;gap:${theme.spacing.md}px`,
          [leftSide, rightNode]
        )
      : column(heading, `margin:${theme.spacing.sm}px 0`),
    props,
    theme,
    "CardHeader"
  );
}

export function CardFooter(props: CardFooterProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { left, right, children } = displayProps(props);
  const div = (style: string, content?: JSXRenderable) =>
    themedDiv(theme, style, content);
  const leftContent = left ?? theme.brand?.name;
  const rightContent = right ?? theme.brand?.tagline;

  const isDark = theme.code.theme.includes("dark");
  const footerBg =
    theme.surface?.footerBg ??
    (isDark
      ? "linear-gradient(90deg, rgba(34,211,238,0.08) 0%, rgba(167,139,250,0.07) 50%, rgba(244,114,182,0.08) 100%), rgba(255,255,255,0.05)"
      : "linear-gradient(90deg, rgba(34,211,238,0.07) 0%, rgba(167,139,250,0.06) 50%, rgba(244,114,182,0.07) 100%), rgba(255,255,255,0.3)");
  const footerBorder =
    theme.surface?.footerBorder ??
    (isDark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.52)");
  const isFooterFrosted =
    theme.surface?.frosted ??
    (T.card === DEFAULT_CARD_THEME.card || T.card === DARK_CARD_THEME.card);
  const footerBlur = theme.surface?.surfaceBlur ?? 12;
  const footerBackdrop = isFooterFrosted
    ? `backdrop-filter:blur(${footerBlur}px) saturate(140%);-webkit-backdrop-filter:blur(${footerBlur}px) saturate(140%);`
    : "";

  return customizeRoot(
    div(
      `display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:${theme.spacing.md}px;margin:${theme.spacing.sm}px 0;padding:${theme.spacing.md}px ${theme.spacing.lg}px;border-radius:${cssLength(theme.radii.surface)};background:${footerBg};${footerBackdrop}border:${cssLength(theme.border.width)} ${theme.border.style} ${footerBorder};font-size:${theme.typography.sizes.caption}px;color:${T.textMuted};letter-spacing:0.04em`,
      children ?? [
        leftContent != null
          ? div(`font-weight:${theme.typography.weights.strong};color:${T.accentDisk}`, leftContent)
          : null,
        rightContent != null
          ? div(`color:${T.textMuted};margin-left:auto`, rightContent)
          : null,
      ]
    ),
    props,
    theme,
    "CardFooter"
  );
}

export function Row(props: RowProps): JSXElement {
  const theme = themeOf(props);
  const {
    children,
    gap = theme.spacing.rowGap,
    align = "stretch",
    justify = "flex-start",
    wrap = false,
    style = "",
  } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    div(
      `display:flex;flex-direction:row;gap:${gap}px;align-items:${align};justify-content:${justify};flex-wrap:${
        wrap ? "wrap" : "nowrap"
      };${style}`,
      children
    ),
    props,
    theme,
    "Row"
  );
}

export function Col(props: ColProps): JSXElement {
  const theme = themeOf(props);
  const {
    children,
    gap = theme.spacing.rowGap,
    align = "stretch",
    style = "",
  } = displayProps(props);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    column(children, `gap:${gap}px;align-items:${align};${style}`),
    props,
    theme,
    "Col"
  );
}

export function Divider(props: DividerProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { margin = `${theme.spacing.lg}px 0` } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);

  return customizeRoot(
    div(
      `display:flex;height:${cssLength(theme.border.width)};background:linear-gradient(90deg, transparent, ${
        T.divider
      }, transparent);margin:${margin}`
    ),
    props,
    theme,
    "Divider"
  );
}

export function Section(props: SectionProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { title, children, variant = "plain", dotColor, icon, extra } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  const isPanel = variant === "panel";
  const prefixNode =
    icon != null
      ? div(`display:inline-flex;align-items:center;flex-shrink:0`, icon)
      : dotColor
      ? div(`width:8px;height:8px;border-radius:50%;background:${dotColor};flex-shrink:0`)
      : null;
  const titleNode = div(
    isPanel
      ? `${prefixNode ? `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;` : ""}color:${T.text};font-size:${theme.typography.sizes.body + 2}px;font-weight:${theme.typography.weights.heading};letter-spacing:0.01em`
      : `${prefixNode ? `display:flex;flex-direction:row;align-items:center;gap:${theme.spacing.sm}px;` : ""}color:${T.textMuted};font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};letter-spacing:0.1em;text-transform:uppercase;margin:${theme.spacing.xs}px 0`,
    prefixNode ? [prefixNode, title] : title
  );
  const headerNode =
    extra != null
      ? div(
          `display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:${theme.spacing.sm}px;margin:${isPanel ? `0 0` : `${theme.spacing.xs}px 0`}`,
          [titleNode, extra]
        )
      : titleNode;

  if (isPanel) {
    const isFrosted =
      theme.surface?.frosted ??
      (T.surface === DEFAULT_CARD_THEME.surface || T.surface === DARK_CARD_THEME.surface);
    const isDark = theme.code.theme.includes("dark");
    const panelBorder =
      theme.surface?.surfaceBorder ??
      (isFrosted
        ? isDark
          ? "rgba(255,255,255,0.12)"
          : "rgba(255,255,255,0.55)"
        : T.border);
    const panelBlur = theme.surface?.surfaceBlur ?? 14;
    const panelBackdrop = isFrosted
      ? `backdrop-filter:blur(${panelBlur}px) saturate(140%);-webkit-backdrop-filter:blur(${panelBlur}px) saturate(140%);`
      : "";
    return customizeRoot(
      column(
        [
          headerNode,
          column(children, `gap:${theme.spacing.md}px`),
        ],
        `background:${T.surface};${panelBackdrop}border:${cssLength(theme.border.width)} ${theme.border.style} ${panelBorder};border-radius:${cssLength(theme.radii.surface)};padding:${theme.spacing.lg}px;margin:${theme.spacing.sm}px 0;gap:${theme.spacing.md}px;box-shadow:${T.shadowSm}`
      ),
      props,
      theme,
      "Section"
    );
  }

  return customizeRoot(
    column(
      [
        headerNode,
        column(
          children,
          `margin:${theme.spacing.sectionGap ?? theme.spacing.xs}px 0`
        ),
      ],
      `padding:${theme.spacing.lg}px 0;margin:${
        theme.spacing.sm
      }px 0;border-top:${cssLength(theme.border.width)} ${theme.border.style} ${
        T.divider
      }`
    ),
    props,
    theme,
    "Section"
  );
}

export function DualSection(props: DualSectionProps): JSXElement {
  const theme = themeOf(props);
  const T = theme.palette;
  const { left, right } = displayProps(props);
  const div = (style: string, children?: JSXRenderable) =>
    themedDiv(theme, style, children);
  const column = (children: JSXRenderable, style = "") =>
    themedColumn(theme, children, style);

  return customizeRoot(
    column(
      [
        jsx(Row, {
          gap: theme.spacing.xl,
          style: `margin:${theme.spacing.xs}px 0`,
          children: [left, right].map((side) =>
            div(
              `display:flex;flex:1;min-width:0;color:${T.textMuted};font-size:${theme.typography.sizes.caption}px;font-weight:${theme.typography.weights.strong};letter-spacing:0.1em;text-transform:uppercase;line-height:${theme.typography.lineHeight}`,
              side.title
            )
          ),
        }),
        jsx(Row, {
          gap: theme.spacing.xl,
          align: "flex-start",
          style: `margin:${theme.spacing.xs}px 0`,
          children: [left, right].map((side) =>
            column(
              jsx(KvTable, {
                rows: side.rows,
                labelWidth: theme.layout.compactLabelWidth,
              }),
              "flex:1;min-width:0"
            )
          ),
        }),
      ],
      `padding:${theme.spacing.lg}px 0;margin:${
        theme.spacing.sm
      }px 0;border-top:${cssLength(theme.border.width)} ${theme.border.style} ${
        T.divider
      }`
    ),
    props,
    theme,
    "DualSection"
  );
}
