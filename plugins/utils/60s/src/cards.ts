import { jsx, renderToHtml } from '@zhin.js/jsx';
import {
  CardHeader,
  composeCard,
  DEFAULT_CARD_THEME,
  Divider,
  Row,
  StatChip,
} from '@zhin.js/components';
import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';
import type { SixtySNewsData } from './handlers/60s-news.js';
import type { MoyuData } from './handlers/moyu.js';
import type { GoldPriceData } from './handlers/gold-price.js';
import type { FuelPriceData } from './handlers/fuel-price.js';

export const BRIEFING_CARD_WIDTH = 480;

const T = DEFAULT_CARD_THEME;

export async function buildNewsCardHtml(data: SixtySNewsData, locale?: Locale): Promise<string> {
  const title = locale === 'en' ? 'Daily 60s News' : '每日 60 秒读懂世界';
  const rows = data.news.map((item, index) =>
    jsx('div', {
      style: `display:flex;flex-direction:row;align-items:flex-start;gap:8px;padding:5px 0;border-bottom:1px solid ${T.divider}`,
      children: [
        jsx('span', {
          style: `min-width:20px;height:20px;border-radius:6px;background:${T.accentCpu};color:${T.onAccent};font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px`,
          children: String(index + 1),
        }),
        jsx('span', {
          style: `font-size:13px;line-height:1.5;color:${T.text}`,
          children: item,
        }),
      ],
    }),
  );

  return renderToHtml(
    composeCard(
      [
        jsx(CardHeader, {
          title,
          subtitle: data.date || undefined,
        }),
        jsx('div', {
          style: 'display:flex;flex-direction:column;margin-top:4px',
          children: rows,
        }),
        data.tip
          ? jsx('div', {
              style: `margin-top:12px;padding:10px 12px;border-radius:10px;background:${T.canvas};border-left:3px solid ${T.barWarn};font-size:12px;line-height:1.5;color:${T.textSecondary}`,
              children: `💡 ${data.tip}`,
            })
          : null,
      ],
      { width: BRIEFING_CARD_WIDTH },
    ),
  );
}

export async function buildMoyuCardHtml(data: MoyuData, locale?: Locale): Promise<string> {
  const title = t(locale)('moyu');
  if (data.rawText !== undefined) {
    return renderToHtml(
      composeCard(
        [
          jsx(CardHeader, { title }),
          jsx('div', {
            style: `margin-top:8px;padding:12px 14px;border-radius:10px;background:${T.canvas};font-size:13px;line-height:1.6;color:${T.text};white-space:pre-wrap`,
            children: data.rawText,
          }),
        ],
        { width: BRIEFING_CARD_WIDTH },
      ),
    );
  }

  const subtitle = [data.gregorian, data.weekday].filter(Boolean).join(' ');
  const badges: Array<{ label: string; accent: string }> = [];
  if (data.isWorkday !== undefined) {
    badges.push({
      label: data.isWorkday ? t(locale)('workday') : t(locale)('dayoff'),
      accent: data.isWorkday ? T.accentCpu : T.accentDisk,
    });
  }
  if (data.holidayName) badges.push({ label: `🎉 ${data.holidayName}`, accent: T.barWarn });
  if (data.solarTerm) badges.push({ label: `🌿 ${data.solarTerm}`, accent: T.accentMem });
  for (const fest of data.festivals) {
    badges.push({ label: `🎊 ${fest}`, accent: T.accentCpu });
  }

  const lunarText = (data.lunarMonth || data.lunarDay)
    ? t(locale)('lunar', { month: data.lunarMonth, day: data.lunarDay, year: data.lunarYear })
    : '';

  return renderToHtml(
    composeCard(
      [
        jsx(CardHeader, {
          title,
          subtitle: subtitle || undefined,
        }),
        lunarText
          ? jsx('div', {
              style: `font-size:13px;color:${T.textSecondary};margin:2px 0 8px`,
              children: lunarText,
            })
          : null,
        badges.length > 0
          ? jsx('div', {
              style: 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px',
              children: badges.map((badge) =>
                jsx('span', {
                  style: `padding:3px 9px;border-radius:999px;background:${T.canvas};border:1px solid ${badge.accent};color:${T.text};font-size:12px;font-weight:600`,
                  children: badge.label,
                }),
              ),
            })
          : null,
        data.countdown.length > 0 ? jsx(Divider, {}) : null,
        data.countdown.length > 0
          ? jsx('div', {
              style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px',
              children: data.countdown.map((item) =>
                jsx(StatChip, {
                  label: item.name,
                  value: locale === 'en' ? `${item.days} d` : `${item.days} 天`,
                  accent: T.accentCpu,
                }),
              ),
            })
          : null,
      ],
      { width: BRIEFING_CARD_WIDTH },
    ),
  );
}

export async function buildGoldCardHtml(data: GoldPriceData, locale?: Locale): Promise<string> {
  const title = t(locale)('gold');
  const rows = data.metals.map((item) =>
    jsx('div', {
      style: `display:flex;flex-direction:row;align-items:baseline;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:8px;background:${T.canvas}`,
      children: [
        jsx('span', {
          style: `font-size:13px;font-weight:600;color:${T.text}`,
          children: item.name,
        }),
        jsx('span', {
          style: 'display:flex;flex-direction:row;align-items:baseline;gap:4px',
          children: [
            jsx('span', {
              style: `font-size:16px;font-weight:800;color:${T.barWarn}`,
              children: `${item.symbol}${item.price}`,
            }),
            jsx('span', {
              style: `font-size:11px;color:${T.textSecondary}`,
              children: item.unit,
            }),
          ],
        }),
      ],
    }),
  );

  return renderToHtml(
    composeCard(
      [
        jsx(CardHeader, {
          title,
          subtitle: data.date ? `📅 ${data.date}` : undefined,
        }),
        rows.length > 0
          ? jsx('div', {
              style: 'display:flex;flex-direction:column;gap:6px;margin-top:6px',
              children: rows,
            })
          : data.fallbackPrice
            ? jsx('div', {
                style: `margin-top:8px;font-size:20px;font-weight:800;color:${T.barWarn}`,
                children: t(locale)('goldPrice', { price: data.fallbackPrice }),
              })
            : null,
      ],
      { width: BRIEFING_CARD_WIDTH },
    ),
  );
}

export async function buildFuelCardHtml(data: FuelPriceData, locale?: Locale): Promise<string> {
  const title = t(locale)('fuel');
  return renderToHtml(
    composeCard(
      [
        jsx(CardHeader, {
          title,
          subtitle: data.region ? `📍 ${data.region}` : undefined,
        }),
        data.items.length > 0
          ? jsx(Row, {
              gap: 8,
              children: data.items.map((item) =>
                jsx(StatChip, {
                  label: item.name,
                  value: item.priceDesc,
                  accent: T.accentDisk,
                }),
              ),
            })
          : null,
        data.trend
          ? jsx('div', {
              style: `margin-top:10px;padding:10px 12px;border-radius:10px;background:${T.canvas};border-left:3px solid ${T.accentCpu};font-size:12px;line-height:1.5;color:${T.textSecondary}`,
              children: `📊 ${data.trend}`,
            })
          : null,
      ],
      { width: BRIEFING_CARD_WIDTH },
    ),
  );
}
