import { jsx, type JSXRenderable } from "@zhin.js/jsx";
import {
  CARD_SKINS,
  Card,
  CardCanvas,
  createCardTheme,
  DEFAULT_CARD_THEME,
  DEFAULT_THEME,
  formatCount,
  StatChip,
  ThemeProvider,
  type CardSkinName,
  type ComponentTheme,
} from "@zhin.js/components";

export const CARD_CANVAS = DEFAULT_CARD_THEME.canvas;
export const CARD_THEME = DEFAULT_CARD_THEME;
export const CARD_WIDTH = DEFAULT_THEME.layout.cardWidth;

export { formatCount, StatChip, type CardSkinName };

export function resolveCardSkin(skin: unknown): CardSkinName {
  return typeof skin === "string" && Object.prototype.hasOwnProperty.call(CARD_SKINS, skin)
    ? (skin as CardSkinName)
    : "aurora";
}

export function cardThemeFor(skin?: CardSkinName): ComponentTheme {
  return createCardTheme({ skin: resolveCardSkin(skin) });
}

export function elevatedCard(inner: JSXRenderable) {
  return jsx(Card, { children: inner });
}

export function cardShell(inner: JSXRenderable, width?: number, skin?: CardSkinName) {
  const canvas = jsx(CardCanvas, { children: inner, ...(width !== undefined ? { width } : {}) });
  if (!skin || skin === "aurora") return canvas;
  return jsx(ThemeProvider, { theme: cardThemeFor(skin), children: canvas });
}
