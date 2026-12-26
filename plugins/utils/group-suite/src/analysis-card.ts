import { messages as t } from './i18n.js';
import { jsx, renderToHtml } from "@zhin.js/jsx";
import {
  BarChart,
  CardHeader,
  ProfileRow,
  QuoteCard,
  Row,
  Section,
  StatChip,
  TopicItem,
} from "@zhin.js/components";
import type { AnalysisReportData } from "./analysis.js";
import {
  CARD_THEME,
  cardShell,
  cardThemeFor,
  elevatedCard,
  formatCount,
  type CardSkinName,
} from "./card-layout.js";

export const ANALYSIS_REPORT_CANVAS = CARD_THEME.canvas;

export async function buildAnalysisReportHtml(
  data: AnalysisReportData,
  locale?: import('zhin.js/i18n').Locale,
  skin?: CardSkinName,
): Promise<string> {
  const palette = cardThemeFor(skin).palette;
  const T = {
    ...palette,
    accentMsg: palette.accentMem,
    accentPeople: palette.accentCpu,
    accentChars: palette.accentDisk,
    accentHour: palette.barWarn,
  } as const;
  const { stats, channelName, days, startDate, endDate, llm } = data;
  const title = channelName ? t(locale)('analysisNamed', { name: channelName }) : t(locale)('analysis');
  const peakLabel = `${String(stats.mostActiveHour).padStart(2, "0")}:00`;
  const hourlyValues = Array.from(
    { length: 24 },
    (_, hour) => stats.hourlyDistribution[hour] || 0
  );

  const llmBlocks = [
    llm?.topics?.length
      ? jsx(Section, {
          title: t(locale)('topics'),
          children: llm.topics.map((topic, i) =>
            jsx(TopicItem, {
              index: i + 1,
              title: topic.topic,
              summary: topic.summary,
            })
          ),
        })
      : "",
    llm?.quotes?.length
      ? jsx(Section, {
          title: t(locale)('quotes'),
          children: llm.quotes.map((quote, i) =>
            jsx(QuoteCard, {
              index: i + 1,
              content: quote.content,
              author: quote.sender,
              reason: quote.reason,
            })
          ),
        })
      : "",
    llm?.userTitles?.length
      ? jsx(Section, {
          title: t(locale)('profiles'),
          children: llm.userTitles.map((user, i) =>
            jsx(ProfileRow, {
              index: i + 1,
              name: user.name,
              badge: user.title,
              reason: user.reason,
            })
          ),
        })
      : "",
  ];

  const body = elevatedCard([
    jsx(CardHeader, {
      title,
      subtitle: t(locale)('analysisRange', { start: startDate, end: endDate, days }),
    }),
    jsx(Row, {
      children: [
        jsx(StatChip, {
          label: t(locale)('messages'),
          value: formatCount(stats.messageCount),
          accent: T.accentMsg,
        }),
        jsx(StatChip, {
          label: t(locale)('participants'),
          value: formatCount(stats.participantCount),
          accent: T.accentPeople,
        }),
      ],
      gap: 10,
      style: "margin-bottom:10px",
    }),
    jsx(Row, {
      children: [
        jsx(StatChip, {
          label: t(locale)('characters'),
          value: formatCount(stats.totalChars),
          accent: T.accentChars,
        }),
        jsx(StatChip, {
          label: t(locale)('active'),
          value: peakLabel,
          accent: T.accentHour,
        }),
      ],
      gap: 10,
      style: "margin-bottom:4px",
    }),
    jsx(Section, {
      title: t(locale)('hourDistribution'),
      children: jsx(BarChart, {
        values: hourlyValues,
        peakIndex: stats.mostActiveHour,
        accent: T.accentMsg,
        peakAccent: T.accentHour,
      }),
    }),
    llmBlocks,
  ]);

  return renderToHtml(cardShell(body, undefined, skin));
}
