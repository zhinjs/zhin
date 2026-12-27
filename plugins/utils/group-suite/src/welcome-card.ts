import { jsx, renderToHtml } from '@zhin.js/jsx';
import { CardHeader } from '@zhin.js/components';
import type { Locale } from 'zhin.js/i18n';
import { cardShell, cardThemeFor, elevatedCard, type CardSkinName } from './card-layout.js';
import { messages as t } from './i18n.js';

export interface WelcomeCardInfo {
  readonly memberName: string;
  readonly memberId: string;
  readonly message: string;
}

const NAME_LIMIT = 18;
function shortName(name: string): string {
  const letters = [...name];
  return letters.length > NAME_LIMIT ? `${letters.slice(0, NAME_LIMIT - 1).join('')}…` : name;
}

const AVATAR_SIZE = 56;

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

/**
 * Render `${sender.name}` / `${sender.id}` in a single pass so member names are treated strictly as data
 * and never re-expanded if a member's nickname itself contains template syntax.
 */
export function renderWelcomeTextForCard(
  template: string,
  member: { readonly id: string; readonly name?: string },
): string {
  const displayName = member.name || member.id;
  return template.replace(/\$\{sender\.(name|id)\}/gu, (_match, field: string) =>
    field === 'name' ? displayName : member.id,
  );
}

/** `avatarImage` is a data URL from `embedAvatar`. */
export async function buildWelcomeHtml(
  info: WelcomeCardInfo,
  avatarImage: string | undefined,
  locale?: Locale,
  skin?: CardSkinName,
): Promise<string> {
  const T = cardThemeFor(skin).palette;
  const tr = t(locale);
  return renderToHtml(cardShell(elevatedCard([
    jsx(CardHeader, {
      title: shortName(info.memberName),
      subtitle: tr('welcomeCardSubtitle'),
      avatar: avatar(info.memberName, avatarImage, T),
    }),
    jsx('div', {
      style: `margin:8px 0 12px;padding:12px 14px;border-radius:10px;background:${T.canvas};border-left:3px solid ${T.accentCpu};color:${T.text};font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word`,
      children: info.message,
    }),
    jsx('div', {
      style: `font-size:12px;color:${T.textSecondary}`,
      children: tr('welcomeCardFooter'),
    }),
  ]), undefined, skin));
}
