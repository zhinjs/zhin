import type { Locale } from 'zhin.js/i18n';
import { messages as t } from '../i18n.js';
import { asArray, asRecord, asString, type ApiPayload } from '../api.js';
import type { SixtySClient } from '../client.js';

export interface MoyuCountdownItem {
  readonly name: string;
  readonly days: number;
}

export interface MoyuData {
  readonly rawText?: string;
  readonly gregorian: string;
  readonly weekday: string;
  readonly lunarMonth: string;
  readonly lunarDay: string;
  readonly lunarYear: string;
  readonly holidayName: string;
  readonly solarTerm: string;
  readonly isWorkday?: boolean;
  readonly festivals: readonly string[];
  readonly countdown: readonly MoyuCountdownItem[];
}

export async function fetchMoyuData(client: SixtySClient, locale?: Locale): Promise<MoyuData> {
  const data = await client.fetch<ApiPayload | string>('/moyu', undefined, locale);
  if (typeof data === 'string') {
    return {
      rawText: data,
      gregorian: '',
      weekday: '',
      lunarMonth: '',
      lunarDay: '',
      lunarYear: '',
      holidayName: '',
      solarTerm: '',
      festivals: [],
      countdown: [],
    };
  }
  const date = asRecord(data.date);
  const lunar = asRecord(date.lunar);
  const today = asRecord(data.today);
  const festivals = Array.isArray(data.festivals)
    ? data.festivals.map((f: unknown) => (typeof f === 'string' ? f : asString(asRecord(f).name ?? f))).filter(Boolean)
    : [];
  const countdown: MoyuCountdownItem[] = [];
  for (const c of asArray(data.countdown)) {
    const row = asRecord(c);
    if (typeof row.name === 'string' && typeof row.days === 'number') {
      countdown.push({ name: row.name, days: row.days });
    }
  }
  return {
    gregorian: asString(date.gregorian),
    weekday: asString(date.weekday),
    lunarMonth: asString(lunar.monthCN),
    lunarDay: asString(lunar.dayCN),
    lunarYear: asString(lunar.yearGanZhi),
    holidayName: asString(today.holidayName),
    solarTerm: asString(today.solarTerm),
    ...(typeof today.isWorkday === 'boolean' ? { isWorkday: today.isWorkday } : {}),
    festivals,
    countdown,
  };
}

export function formatMoyuText(data: MoyuData, locale?: Locale): string {
  if (data.rawText !== undefined) return `${t(locale)('moyu')}\n\n${data.rawText}`;
  const lines = [t(locale)('moyu'), ''];
  if (data.gregorian) lines.push(`📅 ${data.gregorian} ${data.weekday}`);
  if (data.lunarMonth || data.lunarDay) {
    lines.push(t(locale)('lunar', { month: data.lunarMonth, day: data.lunarDay, year: data.lunarYear }));
  }
  if (data.holidayName) lines.push(`🎉 ${data.holidayName}`);
  if (data.solarTerm) lines.push(`🌿 ${data.solarTerm}`);
  if (data.isWorkday !== undefined) {
    lines.push(data.isWorkday ? t(locale)('workday') : t(locale)('dayoff'));
  }
  for (const f of data.festivals) {
    lines.push(`🎊 ${f}`);
  }
  if (data.countdown.length > 0) {
    lines.push('');
    for (const c of data.countdown) {
      lines.push(t(locale)('countdown', { name: c.name, days: c.days }));
    }
  }
  return lines.join('\n');
}

export default async function (client: SixtySClient, locale?: Locale): Promise<string> {
  return formatMoyuText(await fetchMoyuData(client, locale), locale);
}
