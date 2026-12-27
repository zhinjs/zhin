import { jsx, type JSXElement } from "@zhin.js/jsx";
import { cssLength, customizeRoot, themedColumn } from "./styles.js";
import { displayProps, themeOf, DEFAULT_CARD_THEME, DARK_CARD_THEME } from "./theme.js";
import { tint } from "./utilities.js";
import type {
  TableProps,
  TableRowProps,
  TableCellProps,
} from "./table-props.js";

/** A display table built from Flex rows, shared by browser and SVG rendering. */
export function Table(props: TableProps): JSXElement {
  const theme = themeOf(props);
  const { caption, headers, rows, children } = displayProps(props);
  const hasHeaders = Boolean(headers?.length);
  const palette = theme.palette;
  const content = [
    caption != null
      ? jsx("div", {
          role: "caption",
          style: {
            display: "flex",
            padding: `${theme.spacing.sm * theme.spacing.scale}px ${
              theme.spacing.md * theme.spacing.scale
            }px`,
            color: palette.textMuted,
            fontSize: theme.typography.sizes.small,
          },
          children: caption,
        })
      : null,
    hasHeaders
      ? jsx(TableRow, {
          header: true,
          separator: caption != null,
          children: headers!.map((value) =>
            jsx(TableCell, { header: true, children: value })
          ),
        })
      : null,
    rows?.map((row, index) =>
      jsx(TableRow, {
        separator: caption != null || hasHeaders || index > 0,
        children: row.map((value) => jsx(TableCell, { children: value })),
      })
    ),
    children,
  ];
  const isFrosted =
    theme.surface?.frosted ??
    (palette.card === DEFAULT_CARD_THEME.card || palette.card === DARK_CARD_THEME.card);
  const isDark = theme.code.theme.includes("dark");
  const tableBorder =
    theme.surface?.surfaceBorder ??
    (isFrosted
      ? isDark
        ? "rgba(255,255,255,0.12)"
        : "rgba(255,255,255,0.55)"
      : palette.border);
  const tableBlur = theme.surface?.surfaceBlur ?? 14;
  const tableBackdrop = isFrosted
    ? `backdrop-filter:blur(${tableBlur}px) saturate(140%);-webkit-backdrop-filter:blur(${tableBlur}px) saturate(140%);`
    : "";
  const table = themedColumn(
    theme,
    content,
    `width:100%;margin:${theme.spacing.xs}px 0;background:${
      palette.card
    };${tableBackdrop}border:${cssLength(theme.border.width)} ${theme.border.style} ${
      tableBorder
    };border-radius:${cssLength(theme.radii.surface)};overflow:hidden;color:${
      palette.textSecondary
    }`
  );
  return customizeRoot(
    jsx(table.type, { ...table.props, role: "table" }),
    props,
    theme,
    "Table"
  );
}

export function TableRow(props: TableRowProps): JSXElement {
  const theme = themeOf(props);
  const { children, header = false, selected = false, separator = true } = displayProps(props);
  const palette = theme.palette;
  const border = separator
    ? `${cssLength(theme.border.width)} ${theme.border.style} ${
        palette.divider
      }`
    : "0";
  return customizeRoot(
    jsx("div", {
      role: "row",
      ...(selected ? { "aria-selected": true } : {}),
      style: {
        display: "flex",
        flexDirection: "row",
        alignItems: "stretch",
        width: "100%",
        minWidth: 0,
        margin: 0,
        gap: 0,
        borderTop: border,
        background:
          header &&
          (theme.surface?.frosted ??
            (palette.surface === DEFAULT_CARD_THEME.surface ||
              palette.surface === DARK_CARD_THEME.surface))
            ? `linear-gradient(90deg, ${tint(palette.accentMem, 0.07)}, ${tint(palette.accentDisk, 0.06)}, ${tint(palette.accentSwap, 0.06)})`
            : header || selected
            ? palette.surface
            : palette.card.includes("gradient(")
            ? "transparent"
            : palette.card,
        color: header ? palette.text : palette.textSecondary,
        fontWeight: header
          ? theme.typography.weights.strong
          : theme.typography.weights.normal,
      },
      children,
    }),
    props,
    theme,
    "TableRow"
  );
}

export function TableCell(props: TableCellProps): JSXElement {
  const theme = themeOf(props);
  const {
    children,
    icon,
    header = false,
    fixed,
    width,
    align = "left",
  } = displayProps(props);
  const palette = theme.palette;
  const hasIcon = icon != null && typeof icon !== "boolean";
  return customizeRoot(
    jsx("div", {
      role: header ? "columnheader" : "cell",
      style: {
        display: "flex",
        flexDirection: hasIcon ? "row" : "column",
        justifyContent: hasIcon
          ? align === "center"
            ? "center"
            : align === "right"
            ? "flex-end"
            : "flex-start"
          : "center",
        alignItems: hasIcon
          ? "center"
          : align === "center"
          ? "center"
          : align === "right"
          ? "flex-end"
          : "flex-start",
        ...(hasIcon ? { gap: `${theme.spacing.xs * theme.spacing.scale}px` } : {}),
        flex: width === undefined ? 1 : "none",
        ...(width === undefined ? {} : { width }),
        minWidth: 0,
        boxSizing: "border-box",
        margin: 0,
        padding: `${theme.spacing.sm * theme.spacing.scale}px ${
          theme.spacing.md * theme.spacing.scale
        }px`,
        textAlign: align,
        ...(header ? { fontWeight: theme.typography.weights.strong } : {}),
        ...(fixed === "left"
          ? {
              position: "sticky",
              left: 0,
              zIndex: header ? 3 : 2,
              background: header || palette.card.includes("gradient(") ? palette.surface : palette.card,
              borderRight: `${cssLength(theme.border.width)} ${theme.border.style} ${palette.divider}`,
            }
          : fixed === "right"
          ? {
              position: "sticky",
              right: 0,
              zIndex: header ? 3 : 2,
              background: header || palette.card.includes("gradient(") ? palette.surface : palette.card,
              borderLeft: `${cssLength(theme.border.width)} ${theme.border.style} ${palette.divider}`,
            }
          : {}),
      },
      children: hasIcon ? [icon, children] : children,
    }),
    props,
    theme,
    "TableCell"
  );
}
