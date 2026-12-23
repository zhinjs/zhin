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
  const canvasBg = useAuroraWash
    ? `radial-gradient(circle at 12% 6%, rgba(34,211,238,0.11), transparent 44%), radial-gradient(circle at 88% 10%, rgba(244,114,182,0.10), transparent 44%), ${backgroundColor}`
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

  return customizeRoot(
    column(
      children,
      `width:100%;padding:${
        theme.spacing.cardPadding ?? `${theme.spacing.xl}px`
      };background:${T.card};border:${cssLength(theme.border.width)} ${
        theme.border.style
      } ${T.border};border-radius:${cssLength(theme.radii.card)};box-shadow:${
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

  return customizeRoot(
    column(
      children,
      `background:${T.surface};border:${cssLength(theme.border.width)} ${
        theme.border.style
      } ${T.border};border-radius:${cssLength(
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
            `width:48px;height:48px;padding:2px;border-radius:14px;background:${RAINBOW_GRADIENT};flex-shrink:0;display:flex;align-items:center;justify-content:center`,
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
            isAurora && !isDarkTheme ? "rgba(255,255,255,0.82)" : tint(accent, 0.14)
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
    const auroraBg = isDarkTheme
      ? "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 48%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 52%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 46%), linear-gradient(135deg, #15252b 0%, #1a2130 52%, #221d28 100%)"
      : "radial-gradient(circle at 10% 18%, rgba(34,211,238,0.22), transparent 48%), radial-gradient(circle at 58% 0%, rgba(167,139,250,0.20), transparent 52%), radial-gradient(circle at 96% 26%, rgba(244,114,182,0.20), transparent 46%), linear-gradient(135deg, #f0fdfc 0%, #f5f3ff 52%, #fdf4f8 100%)";
    return customizeRoot(
      column(
        [
          div(`padding:${theme.spacing.lg}px ${theme.spacing.lg}px`, content),
          div(`height:1px;width:100%;background:${AURORA_HAIRLINE}`),
        ],
        `background:${auroraBg};border-radius:${cssLength(theme.radii.surface)};margin:${theme.spacing.sm}px 0;overflow:hidden`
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

  return customizeRoot(
    div(
      `display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:${theme.spacing.md}px;margin:${theme.spacing.sm}px 0;padding:${theme.spacing.md}px ${theme.spacing.lg}px;border-radius:${cssLength(theme.radii.surface)};background:linear-gradient(90deg, rgba(34,211,238,0.06) 0%, rgba(167,139,250,0.05) 50%, rgba(244,114,182,0.06) 100%);border-top:${cssLength(theme.border.width)} ${theme.border.style} ${T.divider};font-size:${theme.typography.sizes.caption}px;color:${T.textMuted};letter-spacing:0.04em`,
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
    return customizeRoot(
      column(
        [
          headerNode,
          column(children, `gap:${theme.spacing.md}px`),
        ],
        `background:${T.surface};border:${cssLength(theme.border.width)} ${theme.border.style} ${T.border};border-radius:${cssLength(theme.radii.surface)};padding:${theme.spacing.lg}px;margin:${theme.spacing.sm}px 0;gap:${theme.spacing.md}px;box-shadow:${T.shadowSm}`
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
