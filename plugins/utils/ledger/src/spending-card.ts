import { jsx, renderToHtml } from 'zhin.js/jsx';
import { segment, type SendContent } from 'zhin.js';
import type { Locale } from 'zhin.js/i18n';
import {
  BarRow,
  Card,
  CardCanvas,
  CardHeader,
  DEFAULT_CARD_THEME,
  Row,
  Section,
  StatChip,
} from '@zhin.js/components';
import { messages as t } from './i18n.js';
import { formatCents } from './money.js';
import { periodLabel } from './period.js';
import type { PeriodSummary } from './report-format.js';

export const LEDGER_CARD_WIDTH = 480;
const MAX_CARD_CATEGORIES = 10;

function sharePercent(partCents: number, totalCents: number): string {
  if (totalCents === 0) return '0';
  const tenths = Math.round((partCents * 1000) / totalCents);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

export async function buildSpendingCardHtml(
  summary: PeriodSummary,
  mode: 'summary' | 'stats',
  locale?: Locale,
): Promise<string> {
  const tr = t(locale);
  const period = periodLabel(summary.period, locale);
  const title = mode === 'stats'
    ? `${tr('statistics')} · ${period}`
    : tr('spending', { period });
  const avgCents = Math.round(summary.totalCents / Math.max(1, summary.count));

  const card = jsx(CardCanvas, {
    width: LEDGER_CARD_WIDTH,
    children: jsx(Card, {
      children: [
        jsx(CardHeader, {
          title,
          subtitle: summary.range,
          badge: tr('cardCountUnit', { count: summary.count }),
        }),
        jsx(Row, {
          gap: 10,
          style: 'margin-bottom:8px',
          children: [
            jsx(StatChip, {
              label: tr('cardTotalLabel'),
              value: formatCents(summary.totalCents),
              accent: DEFAULT_CARD_THEME.accentCpu,
            }),
            jsx(StatChip, {
              label: tr('cardCountLabel'),
              value: String(summary.count),
              accent: DEFAULT_CARD_THEME.accentMem,
            }),
            jsx(StatChip, {
              label: tr('cardAvgLabel'),
              value: formatCents(avgCents),
              accent: DEFAULT_CARD_THEME.accentDisk,
            }),
          ],
        }),
        jsx(Section, {
          title: tr('cardCategorySection'),
          children: summary.categories.slice(0, MAX_CARD_CATEGORIES).map((category, index) => {
            const share = sharePercent(category.totalCents, summary.totalCents);
            const percent = summary.totalCents > 0
              ? Math.round((category.totalCents * 100) / summary.totalCents)
              : 0;
            return jsx(BarRow, {
              rank: index + 1,
              label: category.category,
              value: tr('cardBarValue', { amount: formatCents(category.totalCents), share }),
              percent,
            });
          }),
        }),
      ],
    }),
  });

  return renderToHtml(card);
}

export async function buildSpendingCardSegment(
  summary: PeriodSummary,
  mode: 'summary' | 'stats',
  text: string,
  locale?: Locale,
): Promise<SendContent> {
  const html = await buildSpendingCardHtml(summary, mode, locale);
  return segment.html({
    html,
    text,
    width: LEDGER_CARD_WIDTH,
    backgroundColor: DEFAULT_CARD_THEME.canvas,
    fileName: 'ledger-stats.png',
  });
}
