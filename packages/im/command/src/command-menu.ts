import type { Locale } from '@zhin.js/kernel';
import { commandMessages } from './messages.js';

export interface CommandMenuEntry {
  readonly name: string;
  readonly description?: string;
}

/** One plugin of the menu. `name` is its instance path; people read `label` and send one of `phrases`. */
export interface CommandMenuPluginEntry extends CommandMenuEntry {
  readonly label: string;
  /** Localized category heading; entries of one category are adjacent. */
  readonly category: string;
  /** Messages that work as they are, or with `…` replaced by the sender's own text. */
  readonly phrases: readonly string[];
  /** Commands of the plugin the reader may use, including those not in `phrases`. */
  readonly commandTotal: number;
}

export type CommandMenuSkin =
  | 'aurora'
  | 'aurora-dark'
  | 'liquid-glass'
  | 'cyber-neon'
  | 'editorial'
  | 'sakura';

export const COMMAND_MENU_SKINS: readonly CommandMenuSkin[] = [
  'aurora',
  'aurora-dark',
  'liquid-glass',
  'cyber-neon',
  'editorial',
  'sakura',
];

const MENU_SKIN_SET = new Set<string>(COMMAND_MENU_SKINS);

export interface CommandMenuAppearance {
  readonly title?: string;
  readonly subtitle?: string;
  readonly accentColor?: string;
  readonly backgroundImage?: string;
  readonly signature?: string;
  readonly skin?: CommandMenuSkin;
}

export interface CommandMenuSegment {
  readonly type: 'html';
  readonly data: {
    readonly html: string;
    readonly text: string;
    readonly width: number;
    readonly fileName: string;
  };
}

export const MENU_PAGE_SIZE = 50;
/** Chat apps scale the image to a phone's width: a wider card makes the text too small to read there. */
const MENU_IMAGE_WIDTH = 560;
/** Up to this many commands are listed directly instead of by plugin. */
export const MENU_FLAT_SIZE = 8;
/** Example phrases shown per plugin. */
export const MENU_PHRASES = 4;

const escape = (value: string) => value.replace(/[&<>"']/gu, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char] ?? char);

/** Configuration is text/data, never an interpolated CSS or HTML fragment. */
export function readMenuAppearance(value: unknown): CommandMenuAppearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const result: { title?: string; subtitle?: string; accentColor?: string; backgroundImage?: string; signature?: string; skin?: CommandMenuSkin } = {};
  if (typeof input.title === 'string') result.title = input.title.slice(0, 100);
  if (typeof input.subtitle === 'string') result.subtitle = input.subtitle.slice(0, 160);
  if (typeof input.accentColor === 'string' && /^#[\da-f]{6}$/iu.test(input.accentColor)) result.accentColor = input.accentColor;
  if (typeof input.signature === 'string') result.signature = input.signature.slice(0, 100);
  if (typeof input.skin === 'string' && MENU_SKIN_SET.has(input.skin)) result.skin = input.skin as CommandMenuSkin;
  if (typeof input.backgroundImage === 'string') {
    try {
      const url = new URL(input.backgroundImage);
      if (url.protocol === 'https:' || url.protocol === 'http:'
        || /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(url.href)) result.backgroundImage = url.href;
    } catch { /* Invalid optional artwork falls back to the bundled aurora mesh. */ }
  }
  return result;
}

const ICON_GRADIENTS = [
  ['#06b6d4', '#6366f1'],
  ['#22d3ee', '#a78bfa'],
  ['#6366f1', '#ec4899'],
  ['#0f766e', '#06b6d4'],
  ['#f59e0b', '#ec4899'],
] as const;

const SYMBOLS = [
  '<path d="m12 3 2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5Z"/>',
  '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M9 12h6M12 9v6"/>',
  '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  '<circle cx="12" cy="12" r="8"/><path d="m9 12 2 2 4-4"/>',
] as const;

function icon(name: string, plugin = false, idx = 0): string {
  const hash = [...name].reduce((value, char) => (value + (char.codePointAt(0) ?? 0)) % SYMBOLS.length, 0);
  const [c1, c2] = ICON_GRADIENTS[(hash + idx) % ICON_GRADIENTS.length]!;
  const gid = `zg${plugin ? 'p' : 'c'}${idx}`;
  const path = plugin ? SYMBOLS[2] : SYMBOLS[hash]!;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="url(#${gid})" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="${gid}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>${path}</svg>`;
}

interface MenuSkinTokens {
  readonly canvas: string;
  readonly bgOverlay: string;
  readonly shellBg: string;
  readonly shellBorder: string;
  readonly shellShadow: string;
  readonly shellBlur: string;
  readonly headerBg: string;
  readonly headerBorder: string;
  readonly headerShadow: string;
  readonly headerRule: string;
  readonly sectionBg: string;
  readonly sectionBorder: string;
  readonly sectionShadow: string;
  readonly sectionHeadBg: string;
  readonly sectionBlur: string;
  readonly entryBorder: string;
  readonly ink: string;
  readonly ink2: string;
  readonly muted: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillInk: string;
  readonly iconBg: string;
  readonly iconBorder: string;
  readonly phraseBg: string;
  readonly phraseBorder: string;
  readonly footerBg: string;
  readonly footerBorder: string;
  readonly emptyBg: string;
  readonly defaultAccent: string;
}

const MENU_SKIN_STYLES: Readonly<Record<CommandMenuSkin, MenuSkinTokens>> = {
  aurora: {
    canvas: 'radial-gradient(circle at 10% 8%, rgba(34,211,238,0.34), transparent 46%), radial-gradient(circle at 88% 14%, rgba(167,139,250,0.32), transparent 46%), radial-gradient(circle at 84% 88%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 14% 86%, rgba(251,191,36,0.22), transparent 46%), linear-gradient(155deg, #e0f7fa 0%, #ede9fe 52%, #fce7f3 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(255,255,255,0.20), rgba(255,255,255,0.32))',
    shellBg: 'rgba(255,255,255,0.30)',
    shellBorder: 'rgba(255,255,255,0.58)',
    shellShadow: '0 24px 56px -14px rgba(99,102,241,0.18),0 12px 28px -10px rgba(236,72,153,0.12),0 4px 12px -2px rgba(15,23,42,0.06),inset 0 1px 0 rgba(255,255,255,0.75)',
    shellBlur: 'backdrop-filter:blur(22px) saturate(160%);-webkit-backdrop-filter:blur(22px) saturate(160%);',
    headerBg: 'radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%),radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%),radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%),rgba(255,255,255,0.38)',
    headerBorder: 'rgba(255,255,255,0.62)',
    headerShadow: '0 2px 8px rgba(15,23,42,0.05),inset 0 1px 0 rgba(255,255,255,0.65)',
    headerRule: 'linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.42) 18%, rgba(129,140,248,0.42) 50%, rgba(244,114,182,0.38) 82%, transparent 100%)',
    sectionBg: 'rgba(255,255,255,0.36)',
    sectionBorder: 'rgba(255,255,255,0.58)',
    sectionShadow: '0 4px 14px -6px rgba(99,102,241,0.10),inset 0 1px 0 rgba(255,255,255,0.65)',
    sectionHeadBg: 'linear-gradient(90deg, rgba(34,211,238,0.08), rgba(167,139,250,0.07), rgba(244,114,182,0.07))',
    sectionBlur: 'backdrop-filter:blur(14px) saturate(145%);-webkit-backdrop-filter:blur(14px) saturate(145%);',
    entryBorder: 'rgba(15,23,42,0.055)',
    ink: '#0f172a',
    ink2: '#1e293b',
    muted: '#475569',
    pillBg: 'rgba(255,255,255,0.68)',
    pillBorder: 'rgba(255,255,255,0.75)',
    pillInk: '#334155',
    iconBg: 'rgba(255,255,255,0.68)',
    iconBorder: 'rgba(255,255,255,0.78)',
    phraseBg: 'rgba(255,255,255,0.74)',
    phraseBorder: 'rgba(15,23,42,0.10)',
    footerBg: 'linear-gradient(90deg, rgba(34,211,238,0.07) 0%, rgba(167,139,250,0.06) 50%, rgba(244,114,182,0.07) 100%),rgba(255,255,255,0.34)',
    footerBorder: 'rgba(255,255,255,0.56)',
    emptyBg: 'rgba(255,255,255,0.42)',
    defaultAccent: '#6366f1',
  },
  'aurora-dark': {
    canvas: 'radial-gradient(circle at 12% 10%, rgba(34,211,238,0.28), transparent 46%), radial-gradient(circle at 88% 16%, rgba(167,139,250,0.26), transparent 46%), radial-gradient(circle at 80% 88%, rgba(244,114,182,0.24), transparent 48%), radial-gradient(circle at 18% 85%, rgba(52,211,153,0.20), transparent 46%), linear-gradient(155deg, #0d1620 0%, #141428 52%, #181220 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(12,18,25,0.45), rgba(12,18,25,0.62))',
    shellBg: 'rgba(19,30,39,0.48)',
    shellBorder: 'rgba(255,255,255,0.14)',
    shellShadow: '0 26px 60px -14px rgba(0,0,0,0.65),0 12px 32px -12px rgba(34,211,238,0.16),inset 0 1px 0 rgba(255,255,255,0.18)',
    shellBlur: 'backdrop-filter:blur(22px) saturate(160%);-webkit-backdrop-filter:blur(22px) saturate(160%);',
    headerBg: 'radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%),radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%),radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%),rgba(255,255,255,0.07)',
    headerBorder: 'rgba(255,255,255,0.14)',
    headerShadow: '0 4px 12px rgba(0,0,0,0.32),inset 0 1px 0 rgba(255,255,255,0.12)',
    headerRule: 'linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.46) 18%, rgba(167,139,250,0.46) 50%, rgba(244,114,182,0.42) 82%, transparent 100%)',
    sectionBg: 'rgba(255,255,255,0.065)',
    sectionBorder: 'rgba(255,255,255,0.12)',
    sectionShadow: '0 6px 18px rgba(0,0,0,0.28),inset 0 1px 0 rgba(255,255,255,0.10)',
    sectionHeadBg: 'linear-gradient(90deg, rgba(34,211,238,0.10), rgba(167,139,250,0.09), rgba(244,114,182,0.09))',
    sectionBlur: 'backdrop-filter:blur(14px) saturate(145%);-webkit-backdrop-filter:blur(14px) saturate(145%);',
    entryBorder: 'rgba(255,255,255,0.08)',
    ink: '#f8fafc',
    ink2: '#e2e8f0',
    muted: '#94a3b8',
    pillBg: 'rgba(255,255,255,0.10)',
    pillBorder: 'rgba(255,255,255,0.16)',
    pillInk: '#e2e8f0',
    iconBg: 'rgba(255,255,255,0.09)',
    iconBorder: 'rgba(255,255,255,0.14)',
    phraseBg: 'rgba(255,255,255,0.10)',
    phraseBorder: 'rgba(255,255,255,0.14)',
    footerBg: 'linear-gradient(90deg, rgba(34,211,238,0.08) 0%, rgba(167,139,250,0.07) 50%, rgba(244,114,182,0.08) 100%),rgba(255,255,255,0.05)',
    footerBorder: 'rgba(255,255,255,0.12)',
    emptyBg: 'rgba(255,255,255,0.07)',
    defaultAccent: '#22d3ee',
  },
  'liquid-glass': {
    canvas: 'radial-gradient(circle at 12% 10%, rgba(56,189,248,0.34), transparent 46%), radial-gradient(circle at 86% 12%, rgba(129,140,248,0.28), transparent 46%), radial-gradient(circle at 78% 88%, rgba(45,212,191,0.24), transparent 48%), radial-gradient(circle at 18% 86%, rgba(196,181,253,0.26), transparent 46%), linear-gradient(150deg, #dff4ff 0%, #eef2ff 52%, #e6faf6 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(255,255,255,0.24), rgba(224,242,254,0.38))',
    shellBg: 'linear-gradient(148deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.34) 48%, rgba(224,242,254,0.44) 100%)',
    shellBorder: 'rgba(255,255,255,0.82)',
    shellShadow: '0 28px 64px -16px rgba(14,116,144,0.22),0 12px 28px -10px rgba(79,70,229,0.14),0 2px 6px rgba(15,23,42,0.05),inset 0 1.5px 0 rgba(255,255,255,0.92)',
    shellBlur: 'backdrop-filter:blur(24px) saturate(170%);-webkit-backdrop-filter:blur(24px) saturate(170%);',
    headerBg: 'linear-gradient(135deg, rgba(255,255,255,0.72) 0%, rgba(224,242,254,0.48) 54%, rgba(238,242,255,0.52) 100%)',
    headerBorder: 'rgba(255,255,255,0.86)',
    headerShadow: '0 4px 14px -4px rgba(14,116,144,0.12),inset 0 1px 0 rgba(255,255,255,0.85)',
    headerRule: 'linear-gradient(90deg, transparent 0%, rgba(56,189,248,0.55) 25%, rgba(99,102,241,0.50) 58%, rgba(45,212,191,0.48) 85%, transparent 100%)',
    sectionBg: 'rgba(255,255,255,0.54)',
    sectionBorder: 'rgba(255,255,255,0.78)',
    sectionShadow: '0 4px 14px -4px rgba(14,116,144,0.10),inset 0 1px 0 rgba(255,255,255,0.82)',
    sectionHeadBg: 'linear-gradient(90deg, rgba(56,189,248,0.10), rgba(99,102,241,0.08), rgba(45,212,191,0.08))',
    sectionBlur: 'backdrop-filter:blur(14px) saturate(150%);-webkit-backdrop-filter:blur(14px) saturate(150%);',
    entryBorder: 'rgba(15,23,42,0.065)',
    ink: '#0b1526',
    ink2: '#1e2f47',
    muted: '#546782',
    pillBg: 'rgba(255,255,255,0.78)',
    pillBorder: 'rgba(255,255,255,0.88)',
    pillInk: '#1e2f47',
    iconBg: 'rgba(255,255,255,0.78)',
    iconBorder: 'rgba(255,255,255,0.88)',
    phraseBg: 'rgba(255,255,255,0.82)',
    phraseBorder: 'rgba(15,23,42,0.10)',
    footerBg: 'linear-gradient(90deg, rgba(56,189,248,0.10) 0%, rgba(99,102,241,0.08) 55%, rgba(45,212,191,0.10) 100%),rgba(255,255,255,0.52)',
    footerBorder: 'rgba(255,255,255,0.76)',
    emptyBg: 'rgba(255,255,255,0.56)',
    defaultAccent: '#0284c7',
  },
  'cyber-neon': {
    canvas: 'radial-gradient(circle at 14% 12%, rgba(56,189,248,0.26), transparent 44%), radial-gradient(circle at 86% 16%, rgba(168,85,247,0.28), transparent 46%), radial-gradient(circle at 80% 88%, rgba(244,63,94,0.22), transparent 48%), radial-gradient(circle at 16% 84%, rgba(45,212,191,0.18), transparent 44%), linear-gradient(160deg, #060914 0%, #0d1126 52%, #130b22 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(6,9,20,0.58), rgba(13,17,38,0.74))',
    shellBg: 'linear-gradient(155deg, rgba(19,25,48,0.78) 0%, rgba(12,16,34,0.72) 100%)',
    shellBorder: 'rgba(56,189,248,0.26)',
    shellShadow: '0 28px 64px -14px rgba(0,0,0,0.78),0 0 36px -8px rgba(56,189,248,0.24),inset 0 1px 0 rgba(186,230,253,0.22)',
    shellBlur: 'backdrop-filter:blur(20px) saturate(160%);-webkit-backdrop-filter:blur(20px) saturate(160%);',
    headerBg: 'radial-gradient(circle at 12% 20%, rgba(56,189,248,0.24), transparent 52%),radial-gradient(circle at 88% 18%, rgba(192,132,252,0.24), transparent 52%),rgba(15,23,42,0.62)',
    headerBorder: 'rgba(56,189,248,0.32)',
    headerShadow: '0 6px 16px -4px rgba(0,0,0,0.45),inset 0 1px 0 rgba(186,230,253,0.14)',
    headerRule: 'linear-gradient(90deg, transparent 0%, rgba(56,189,248,0.75) 20%, rgba(192,132,252,0.72) 55%, rgba(244,114,182,0.68) 85%, transparent 100%)',
    sectionBg: 'rgba(255,255,255,0.055)',
    sectionBorder: 'rgba(148,163,184,0.18)',
    sectionShadow: '0 6px 18px rgba(0,0,0,0.38),inset 0 1px 0 rgba(186,230,253,0.10)',
    sectionHeadBg: 'linear-gradient(90deg, rgba(56,189,248,0.12), rgba(168,85,247,0.10), rgba(244,63,94,0.08))',
    sectionBlur: 'backdrop-filter:blur(12px) saturate(145%);-webkit-backdrop-filter:blur(12px) saturate(145%);',
    entryBorder: 'rgba(148,163,184,0.12)',
    ink: '#f8fafc',
    ink2: '#dbeafe',
    muted: '#8ea0c0',
    pillBg: 'rgba(56,189,248,0.12)',
    pillBorder: 'rgba(56,189,248,0.28)',
    pillInk: '#dbeafe',
    iconBg: 'rgba(15,23,42,0.72)',
    iconBorder: 'rgba(56,189,248,0.26)',
    phraseBg: 'rgba(15,23,42,0.70)',
    phraseBorder: 'rgba(148,163,184,0.22)',
    footerBg: 'linear-gradient(90deg, rgba(56,189,248,0.10) 0%, rgba(168,85,247,0.10) 50%, rgba(244,63,94,0.10) 100%),rgba(15,23,42,0.52)',
    footerBorder: 'rgba(56,189,248,0.20)',
    emptyBg: 'rgba(15,23,42,0.55)',
    defaultAccent: '#38bdf8',
  },
  editorial: {
    canvas: 'radial-gradient(circle at 14% 10%, rgba(217,119,6,0.08), transparent 48%), radial-gradient(circle at 88% 88%, rgba(21,128,61,0.06), transparent 48%), linear-gradient(160deg, #f6f2ea 0%, #ede7dc 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(246,242,234,0.72), rgba(237,231,220,0.82))',
    shellBg: '#fffdf9',
    shellBorder: 'rgba(28,25,23,0.13)',
    shellShadow: '0 18px 40px -14px rgba(28,25,23,0.12),0 4px 12px -4px rgba(28,25,23,0.06)',
    shellBlur: '',
    headerBg: 'linear-gradient(180deg, #faf6ee 0%, #f5efe3 100%)',
    headerBorder: 'rgba(28,25,23,0.12)',
    headerShadow: '0 2px 6px -1px rgba(28,25,23,0.05)',
    headerRule: 'linear-gradient(90deg, rgba(180,83,9,0.55) 0%, rgba(21,128,61,0.45) 55%, transparent 100%)',
    sectionBg: '#f8f4ec',
    sectionBorder: 'rgba(28,25,23,0.10)',
    sectionShadow: '0 2px 6px -1px rgba(28,25,23,0.04)',
    sectionHeadBg: '#f3ede1',
    sectionBlur: '',
    entryBorder: 'rgba(28,25,23,0.08)',
    ink: '#1c1917',
    ink2: '#292524',
    muted: '#78716c',
    pillBg: '#fffdf9',
    pillBorder: 'rgba(28,25,23,0.14)',
    pillInk: '#292524',
    iconBg: '#fffdf9',
    iconBorder: 'rgba(28,25,23,0.12)',
    phraseBg: '#fffdf9',
    phraseBorder: 'rgba(28,25,23,0.14)',
    footerBg: '#f8f4ec',
    footerBorder: 'rgba(28,25,23,0.10)',
    emptyBg: '#f8f4ec',
    defaultAccent: '#b45309',
  },
  sakura: {
    canvas: 'radial-gradient(circle at 12% 10%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 88% 14%, rgba(251,146,60,0.24), transparent 48%), radial-gradient(circle at 82% 88%, rgba(192,132,252,0.26), transparent 48%), radial-gradient(circle at 16% 86%, rgba(253,164,175,0.28), transparent 46%), linear-gradient(155deg, #fff1f5 0%, #fdf2f8 50%, #fff7ed 100%)',
    bgOverlay: 'linear-gradient(180deg, rgba(255,241,245,0.28), rgba(253,242,248,0.42))',
    shellBg: 'linear-gradient(150deg, rgba(255,255,255,0.66) 0%, rgba(255,245,248,0.44) 100%)',
    shellBorder: 'rgba(255,255,255,0.82)',
    shellShadow: '0 26px 58px -14px rgba(219,39,119,0.18),0 10px 26px -10px rgba(147,51,234,0.12),inset 0 1.5px 0 rgba(255,255,255,0.9)',
    shellBlur: 'backdrop-filter:blur(20px) saturate(155%);-webkit-backdrop-filter:blur(20px) saturate(155%);',
    headerBg: 'radial-gradient(circle at 10% 18%, rgba(244,114,182,0.20), transparent 52%),radial-gradient(circle at 90% 22%, rgba(251,146,60,0.18), transparent 50%),rgba(255,255,255,0.52)',
    headerBorder: 'rgba(255,255,255,0.84)',
    headerShadow: '0 4px 12px -4px rgba(219,39,119,0.10),inset 0 1px 0 rgba(255,255,255,0.82)',
    headerRule: 'linear-gradient(90deg, transparent 0%, rgba(244,114,182,0.55) 22%, rgba(251,146,60,0.50) 56%, rgba(192,132,252,0.48) 84%, transparent 100%)',
    sectionBg: 'rgba(255,255,255,0.56)',
    sectionBorder: 'rgba(255,255,255,0.78)',
    sectionShadow: '0 4px 12px -4px rgba(219,39,119,0.09),inset 0 1px 0 rgba(255,255,255,0.78)',
    sectionHeadBg: 'linear-gradient(90deg, rgba(244,114,182,0.10), rgba(251,146,60,0.08), rgba(192,132,252,0.09))',
    sectionBlur: 'backdrop-filter:blur(12px) saturate(145%);-webkit-backdrop-filter:blur(12px) saturate(145%);',
    entryBorder: 'rgba(157,23,77,0.07)',
    ink: '#2b1322',
    ink2: '#4a2038',
    muted: '#865872',
    pillBg: 'rgba(255,255,255,0.78)',
    pillBorder: 'rgba(255,255,255,0.86)',
    pillInk: '#4a2038',
    iconBg: 'rgba(255,255,255,0.78)',
    iconBorder: 'rgba(255,255,255,0.86)',
    phraseBg: 'rgba(255,255,255,0.80)',
    phraseBorder: 'rgba(157,23,77,0.12)',
    footerBg: 'linear-gradient(90deg, rgba(244,114,182,0.10) 0%, rgba(251,146,60,0.08) 55%, rgba(192,132,252,0.09) 100%),rgba(255,255,255,0.50)',
    footerBorder: 'rgba(255,255,255,0.76)',
    emptyBg: 'rgba(255,255,255,0.58)',
    defaultAccent: '#db2777',
  },
};

/** Presentation only: the unified outbound pipeline owns image rendering and fallback. */
export function renderCommandMenu(
  title: string,
  commands: readonly CommandMenuEntry[],
  children: readonly CommandMenuPluginEntry[],
  hint: string | undefined,
  text: string,
  options: { readonly page?: number; readonly pages?: number; readonly locale?: Locale; readonly commandTotal?: number; readonly pluginTotal?: number; readonly appearance?: CommandMenuAppearance; readonly commandsLast?: boolean } = {},
): CommandMenuSegment {
  const locale = options.locale ?? 'zh-CN';
  const appearance = options.appearance ?? {};
  const skinKey: CommandMenuSkin =
    typeof appearance.skin === 'string' && MENU_SKIN_SET.has(appearance.skin)
      ? (appearance.skin as CommandMenuSkin)
      : 'aurora';
  const skin = MENU_SKIN_STYLES[skinKey];
  // CSS string escaping prevents an artwork URL from closing <style>.
  const customBg = appearance.backgroundImage
    ? `${skin.bgOverlay}, url(${JSON.stringify(appearance.backgroundImage).replace(/</gu, '\\3c ').replace(/>/gu, '\\3e ')}) center/cover no-repeat`
    : skin.canvas;

  const messages = commandMessages(locale);
  const section = (label: string, count: string, columns: string, items: readonly string[]) => items.length === 0 ? ''
    : `<section><div class="section-head"><h2>${escape(label)}</h2>${count ? `<span class="count-pill">${escape(count)}</span>` : ''}</div><div class="grid ${columns}">${items.join('')}</div></section>`;
  const commandSection = section(options.commandsLast ? messages('moreCommands') : messages('commandIndex'),
    options.commandsLast ? '' : (options.pages ?? 1) > 1 ? `${commands.length} / ${options.commandTotal ?? commands.length}` : String(commands.length), 'three', commands.map((item, idx) =>
      `<div class="entry"><div class="icon">${icon(item.name, false, idx)}</div><div class="copy"><div class="name">${escape(item.name)}</div>${item.description
        ? `<div class="description">${escape(item.description)}</div>` : ''}</div></div>`));
  const pluginSections = [...new Set(children.map(item => item.category))].map(category => {
    const items = children.filter(item => item.category === category);
    return section(category, String(items.length), items.length === 1 ? 'one' : 'two', items.map(item => {
      const more = item.commandTotal > item.phrases.length ? `<span class="more">${escape(messages('phraseMore', { count: item.commandTotal }))}</span>` : '';
      return `<div class="entry"><div class="icon">${icon(item.name, true, children.indexOf(item))}</div><div class="copy"><div class="name">${escape(item.label)}</div><div class="phrases">${
        item.phrases.map(phrase => `<span class="phrase">${escape(phrase)}</span>`).join('')}${more}</div></div></div>`;
    }));
  }).join('');
  const page = options.page ?? 1;
  const pages = options.pages ?? 1;
  const accent = appearance.accentColor ?? skin.defaultAccent;

  return {
    type: 'html',
    data: {
      width: MENU_IMAGE_WIDTH, fileName: 'command-menu.png', text,
      // A fragment, not a document: the renderer then crops the image to the card instead of a full window.
      html: `<style>
*{box-sizing:border-box}
body{margin:0}
main{color:${skin.ink};font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;font-size:15px;line-height:1.4;-webkit-font-smoothing:antialiased;--accent:${accent}}
main{padding:16px;background:${customBg}}
.shell{background:${skin.shellBg};${skin.shellBlur}border:1px solid ${skin.shellBorder};border-radius:18px;padding:14px;box-shadow:${skin.shellShadow};display:flex;flex-direction:column;gap:10px}
header{background:${skin.headerBg};${skin.sectionBlur}border:1px solid ${skin.headerBorder};border-radius:12px;box-shadow:${skin.headerShadow};overflow:hidden}
.head-inner{padding:12px 16px 10px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.head-rule{height:1px;width:100%;background:${skin.headerRule}}
h1{margin:0;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:${skin.ink};line-height:1.2}
.subtitle{margin:2px 0 0;font-size:13px;color:${skin.muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pills{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;flex-shrink:0}
.pill{font-size:13px;font-weight:700;padding:3px 9px;border-radius:999px;background:${skin.pillBg};border:1px solid ${skin.pillBorder};color:${skin.pillInk};font-variant-numeric:tabular-nums;white-space:nowrap}
.pill.accent{color:var(--accent)}
section{background:${skin.sectionBg};${skin.sectionBlur}border:1px solid ${skin.sectionBorder};border-radius:12px;box-shadow:${skin.sectionShadow};overflow:hidden}
.section-head{display:flex;justify-content:space-between;align-items:center;padding:8px 14px;background:${skin.sectionHeadBg};border-bottom:1px solid ${skin.entryBorder}}
h2{margin:0;font-size:14px;font-weight:700;letter-spacing:0.04em;color:${skin.ink2}}
.count-pill{font-size:13px;font-weight:600;color:${skin.muted};font-variant-numeric:tabular-nums}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
.grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.grid.one{grid-template-columns:minmax(0,1fr)}
.entry{display:flex;align-items:center;gap:9px;padding:9px 11px;min-width:0;border-bottom:1px solid ${skin.entryBorder};border-right:1px solid ${skin.entryBorder}}
.three .entry:nth-child(3n),.two .entry:nth-child(2n),.one .entry{border-right:0}
.icon{width:26px;height:26px;flex:0 0 26px;border-radius:7px;background:${skin.iconBg};border:1px solid ${skin.iconBorder};display:flex;align-items:center;justify-content:center;padding:4px}
.icon svg{display:block;width:100%;height:100%}
.copy{min-width:0;flex:1}
.name{font-size:15.5px;font-weight:700;color:${skin.ink};overflow-wrap:break-word;white-space:pre-wrap;line-height:1.25}
.description{margin:2px 0 0;color:${skin.muted};font-size:13px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap}
.phrases{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;margin-top:5px}
.phrase{font-size:14px;line-height:1.35;color:${skin.ink2};background:${skin.phraseBg};border:1px solid ${skin.phraseBorder};border-radius:6px;padding:1px 7px;overflow-wrap:anywhere}
.more{font-size:13px;color:${skin.muted}}
footer{padding:9px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;background:${skin.footerBg};${skin.sectionBlur}border:1px solid ${skin.footerBorder};border-radius:12px}
.hint{font-size:13.5px;color:${skin.muted};white-space:pre-wrap;overflow-wrap:anywhere}
.page{font-size:13px;font-weight:700;color:var(--accent);background:${skin.pillBg};border:1px solid ${skin.pillBorder};padding:2px 9px;border-radius:999px;white-space:nowrap;font-variant-numeric:tabular-nums}
.signature{text-align:center;font-size:12px;letter-spacing:2px;color:${skin.muted}}
.empty{margin:0;padding:20px;background:${skin.emptyBg};border:1px solid ${skin.sectionBorder};border-radius:12px;color:${skin.muted};text-align:center}
@media (max-width:600px){.grid.three{grid-template-columns:repeat(2,minmax(0,1fr))}.three .entry:nth-child(3n){border-right:1px solid ${skin.entryBorder}}.three .entry:nth-child(2n){border-right:0}}
@media (max-width:440px){main{padding:10px}.shell{padding:10px}.head-inner{flex-direction:column;align-items:flex-start}.grid.three,.grid.two{grid-template-columns:minmax(0,1fr)}.grid .entry:nth-child(n){border-right:0}.name{overflow-wrap:break-word}}
</style><main lang="${locale}"><div class="shell"><header><div class="head-inner"><div style="min-width:0;flex:1"><h1>${escape(appearance.title || title)}</h1><div class="subtitle">${escape(appearance.subtitle ?? messages('guideSubtitle'))}</div></div><div class="pills">${commands.length && !options.commandsLast ? `<span class="pill accent">${escape(messages('commandCount', { count: options.commandTotal ?? commands.length }))}</span>` : ''}${children.length ? `<span class="pill">${escape(messages('pluginCount', { count: options.pluginTotal ?? children.length }))}</span>` : ''}</div></div><div class="head-rule"></div></header>
${options.commandsLast ? pluginSections + commandSection : commandSection + pluginSections}${commands.length || children.length ? '' : `<p class="empty">${messages('guideEmpty')}</p>`}
<footer><div class="hint">${escape(hint ?? messages('genericHelpHint'))}</div>${pages > 1 ? `<div class="page">${String(page).padStart(2, '0')} / ${String(pages).padStart(2, '0')}</div>` : ''}</footer>${appearance.signature ? `<div class="signature">${escape(appearance.signature)}</div>` : ''}</div></main>`,
    },
  };
}
