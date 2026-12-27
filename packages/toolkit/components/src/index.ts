export {
  DEFAULT_CARD_THEME,
  DARK_CARD_THEME,
  AURORA_LIGHT_CARD_THEME,
  AURORA_DARK_CARD_THEME,
  LIQUID_GLASS_CARD_THEME,
  CYBER_NEON_CARD_THEME,
  EDITORIAL_CARD_THEME,
  SAKURA_CARD_THEME,
  DEFAULT_THEME,
  DARK_THEME,
  AURORA_LIGHT_THEME,
  AURORA_DARK_THEME,
  LIQUID_GLASS_THEME,
  CYBER_NEON_THEME,
  EDITORIAL_THEME,
  SAKURA_THEME,
  CARD_SKINS,
  createCardTheme,
  ThemeProvider,
} from "./theme.js";
export type {
  CardSkinName,
  CardThemeOptions,
  ComponentName,
  ComponentTheme,
  ThemeOverrides,
  ComponentProps,
  ComponentCustomization,
  DisplayOverrides,
  ThemeProviderProps,
} from "./theme.js";
export type * from "./props.js";
export * from "./layout.js";
export * from "./display.js";
export * from "./charts.js";
export * from "./table.js";
export type * from "./table-props.js";
export * from "./controls.js";
export type * from "./controls-props.js";
export * from "./list.js";
export type * from "./list-props.js";
export * from "./markdown.js";
export type * from "./markdown-props.js";
export * from "./code-block.js";
export type * from "./code-block-props.js";
export {
  LABEL_W,
  LABEL_W_HALF,
  formatCount,
  barTone,
  tint,
} from "./utilities.js";

import { jsx, type JSXElement, type JSXRenderable } from "@zhin.js/jsx";
import { Card, CardCanvas } from "./layout.js";
import type { CardCanvasProps } from "./props.js";

export function composeCard(
  children: JSXRenderable,
  canvas?: Omit<Partial<CardCanvasProps>, "children">
): JSXElement {
  return jsx(CardCanvas, { ...canvas, children: jsx(Card, { children }) });
}
