import { fetchPublicMediaBytes } from '@zhin.js/kernel';
import { jsx, renderToHtml } from '@zhin.js/jsx';
import { CardHeader, Row, StatChip } from '@zhin.js/components';
import type { Locale } from 'zhin.js/i18n';
import { cardShell, cardThemeFor, elevatedCard, type CardSkinName } from './card-layout.js';
import { messages as t } from './i18n.js';

/** What one successful check-in looks like; names and avatars are member data. */
export interface CheckinReceipt {
  readonly name: string;
  /** Public address reported by the platform. */
  readonly avatar?: string;
  /** How many members of this chat have checked in today, this one included. */
  readonly order: number;
  readonly base: number;
  readonly bonus: number;
  readonly points: number;
  readonly streak: number;
  readonly total: number;
}

const AVATAR_FETCH = { timeoutMs: 2000, maxBytes: 1_000_000, allowHttp: true } as const;

/** Embedded rather than linked: a slow avatar host must not hold the reply back. */
export async function embedAvatar(url: string | undefined, fetchBytes = fetchPublicMediaBytes): Promise<string | undefined> {
  if (!url) return undefined;
  const result = await fetchBytes(url, AVATAR_FETCH).catch(() => undefined);
  if (!result?.ok || !/^image\/(?:png|jpeg|gif|webp)$/u.test(result.mimeType ?? '')) return undefined;
  return `data:${result.mimeType};base64,${result.bytes.toString('base64')}`;
}

const NAME_LIMIT = 16;
/** Long names would wrap over several lines or run off the card. */
function shortName(name: string): string {
  const letters = [...name];
  return letters.length > NAME_LIMIT ? `${letters.slice(0, NAME_LIMIT - 1).join('')}…` : name;
}

const AVATAR_SIZE = 56;

/** The initial shows when there is no picture. */
function avatar(name: string, src: string | undefined, palette: ReturnType<typeof cardThemeFor>['palette']) {
  const initial = [...name.trim()][0]?.toUpperCase() ?? '·';
  const circle = `width:${AVATAR_SIZE}px;height:${AVATAR_SIZE}px;border-radius:50%`;
  return jsx('div', {
    style: `position:relative;${circle};flex-shrink:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:${palette.accentMem};color:${palette.onAccent};font-size:24px;font-weight:700`,
    children: [
      jsx('span', { children: initial }),
      src ? jsx('div', { style: `position:absolute;left:0;top:0;${circle};background:url(${src}) center/cover` }) : null,
    ],
  });
}

/** `avatar` is a data URL from {@link embedAvatar}. */
export async function buildCheckinHtml(
  receipt: CheckinReceipt,
  avatarImage: string | undefined,
  locale?: Locale,
  skin?: CardSkinName,
): Promise<string> {
  const T = cardThemeFor(skin).palette;
  const { base, bonus, points, streak, total } = receipt;
  const chip = (label: string, value: string, accent: string) => jsx(StatChip, { label, value, accent });
  return renderToHtml(cardShell(elevatedCard([
    jsx(CardHeader, {
      title: shortName(receipt.name),
      subtitle: t(locale)('cardCheckinOrder', { order: receipt.order }),
      avatar: avatar(receipt.name, avatarImage, T),
    }),
    jsx('div', {
      style: 'display:flex;flex-direction:row;align-items:baseline;gap:10px;margin:4px 0 12px',
      children: [
        jsx('span', { style: `font-size:40px;font-weight:800;line-height:1.1;color:${T.accentDisk}`, children: `+${base + bonus}` }),
        jsx('span', {
          style: `font-size:14px;color:${T.textSecondary}`,
          children: bonus > 0 ? t(locale)('cardCheckinBonus', { base, bonus }) : t(locale)('cardCheckinEarned'),
        }),
      ],
    }),
    jsx(Row, {
      gap: 10,
      children: [
        chip(t(locale)('cardCheckinPoints'), String(points), T.accentCpu),
        chip(t(locale)('cardCheckinStreak'), t(locale)('cardCheckinDays', { days: streak }), T.barWarn),
        chip(t(locale)('cardCheckinTotal'), t(locale)('cardCheckinDays', { days: total }), T.accentDisk),
      ],
    }),
  ]), undefined, skin));
}
