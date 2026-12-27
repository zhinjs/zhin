import type { Locale } from 'zhin.js/i18n';
import { messages as t } from '../i18n.js';
import type { SixtySClient } from '../client.js';

export interface SixtySNewsData {
  readonly date: string;
  readonly news: readonly string[];
  readonly tip: string;
}

export async function fetchNewsData(client: SixtySClient, locale?: Locale): Promise<SixtySNewsData> {
  const data = await client.fetch('/60s', undefined, locale);
  return {
    date: String(data.date || ''),
    news: Array.isArray(data.news) ? data.news.map((item) => String(item)) : [],
    tip: data.tip ? String(data.tip) : '',
  };
}

export function formatNewsText(data: SixtySNewsData, locale?: Locale): string {
  const lines = [t(locale)('news', { date: data.date }), ''];
  if (data.news.length > 0) {
    lines.push(...data.news.map((n, i) => `${i + 1}. ${n}`));
  }
  if (data.tip) lines.push('', `💡 ${data.tip}`);
  return lines.join('\n');
}

export default async function (client: SixtySClient, locale?: Locale): Promise<string> {
  return formatNewsText(await fetchNewsData(client, locale), locale);
}
