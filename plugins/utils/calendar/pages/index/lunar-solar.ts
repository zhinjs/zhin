/**
 * Pure TypeScript Chinese lunar calendar & 24 solar terms helper (zero dependencies).
 */

export interface LunarDateInfo {
  readonly yearGanZhi: string;
  readonly monthDay: string;
  readonly full: string;
}

export interface SolarTermInfo {
  readonly currentTerm: string;
  readonly nextTerm: string;
  readonly isTodayTerm: boolean;
  readonly daysUntilNext: number;
  readonly nextTermDate: string;
  readonly hint: string;
}

interface TermDef {
  readonly zh: string;
  readonly en: string;
  readonly c20: number;
  readonly c21: number;
}

// Ordered from Jan (小寒, 大寒) to Dec (大雪, 冬至)
const SOLAR_TERMS: readonly TermDef[] = [
  { zh: '小寒', en: 'Minor Cold', c20: 6.11, c21: 5.4055 },
  { zh: '大寒', en: 'Major Cold', c20: 20.84, c21: 20.12 },
  { zh: '立春', en: 'Start of Spring', c20: 4.6295, c21: 3.87 },
  { zh: '雨水', en: 'Rain Water', c20: 19.4599, c21: 18.73 },
  { zh: '惊蛰', en: 'Awakening of Insects', c20: 6.3826, c21: 5.63 },
  { zh: '春分', en: 'Spring Equinox', c20: 21.4155, c21: 20.646 },
  { zh: '清明', en: 'Pure Brightness', c20: 5.59, c21: 4.81 },
  { zh: '谷雨', en: 'Grain Rain', c20: 20.888, c21: 20.1 },
  { zh: '立夏', en: 'Start of Summer', c20: 6.318, c21: 5.52 },
  { zh: '小满', en: 'Grain Buds', c20: 21.86, c21: 21.04 },
  { zh: '芒种', en: 'Grain in Ear', c20: 6.5, c21: 5.678 },
  { zh: '夏至', en: 'Summer Solstice', c20: 22.2, c21: 21.37 },
  { zh: '小暑', en: 'Minor Heat', c20: 7.928, c21: 7.108 },
  { zh: '大暑', en: 'Major Heat', c20: 23.65, c21: 22.83 },
  { zh: '立秋', en: 'Start of Autumn', c20: 8.35, c21: 7.5 },
  { zh: '处暑', en: 'End of Heat', c20: 23.95, c21: 23.13 },
  { zh: '白露', en: 'White Dew', c20: 8.44, c21: 7.646 },
  { zh: '秋分', en: 'Autumn Equinox', c20: 23.822, c21: 23.042 },
  { zh: '寒露', en: 'Cold Dew', c20: 9.098, c21: 8.318 },
  { zh: '霜降', en: 'Frost Descent', c20: 24.218, c21: 23.438 },
  { zh: '立冬', en: 'Start of Winter', c20: 8.218, c21: 7.438 },
  { zh: '小雪', en: 'Minor Snow', c20: 23.08, c21: 22.36 },
  { zh: '大雪', en: 'Major Snow', c20: 7.9, c21: 7.18 },
  { zh: '冬至', en: 'Winter Solstice', c20: 22.6, c21: 21.94 },
];

function solarTermDay(year: number, termIndex: number): number {
  const def = SOLAR_TERMS[termIndex]!;
  const c = year >= 2000 ? def.c21 : def.c20;
  const y = year % 100;
  const leapAdjust = termIndex < 4 ? Math.floor((y - 1) / 4) : Math.floor(y / 4);
  return Math.floor(y * 0.2422 + c) - leapAdjust;
}

function toIso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIsoDayUtc(iso: string): number {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(ms) ? Date.now() : ms;
}

export function formatLunarInfo(isoDate: string, isZh: boolean): LunarDateInfo {
  const noon = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(noon.getTime())) {
    return { yearGanZhi: '-', monthDay: '-', full: '-' };
  }
  try {
    const fmt = new Intl.DateTimeFormat(isZh ? 'zh-CN-u-ca-chinese' : 'en-u-ca-chinese', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const parts = fmt.formatToParts(noon);
    const yearName = parts.find(p => p.type === 'yearName')?.value ?? '';
    const month = parts.find(p => p.type === 'month')?.value ?? '';
    const day = parts.find(p => p.type === 'day')?.value ?? '';
    if (isZh) {
      const yearGanZhi = yearName ? `${yearName}年` : '';
      const monthDay = `${month}${day}` || '-';
      return {
        yearGanZhi,
        monthDay,
        full: yearGanZhi ? `${yearGanZhi} ${monthDay}` : monthDay,
      };
    }
    const monthDay = month && day ? `${month} ${day}` : fmt.format(noon);
    const yearGanZhi = yearName ? `Year ${yearName}` : '';
    return {
      yearGanZhi,
      monthDay,
      full: monthDay,
    };
  } catch {
    return { yearGanZhi: '-', monthDay: isoDate, full: isoDate };
  }
}

export function getSolarTermInfo(isoDate: string, isZh: boolean): SolarTermInfo {
  const yearNum = Number(isoDate.slice(0, 4)) || new Date().getUTCFullYear();
  const candidates: Array<{ iso: string; term: TermDef }> = [];
  for (const yr of [yearNum - 1, yearNum, yearNum + 1]) {
    for (let idx = 0; idx < 24; idx += 1) {
      const month = Math.floor(idx / 2) + 1;
      const day = solarTermDay(yr, idx);
      candidates.push({ iso: toIso(yr, month, day), term: SOLAR_TERMS[idx]! });
    }
  }
  candidates.sort((a, b) => a.iso.localeCompare(b.iso));

  let current = candidates[0]!;
  let next = candidates[candidates.length - 1]!;
  for (let i = 0; i < candidates.length; i += 1) {
    const entry = candidates[i]!;
    if (entry.iso <= isoDate) {
      current = entry;
    } else {
      next = entry;
      break;
    }
  }

  const isTodayTerm = current.iso === isoDate;
  const daysUntilNext = Math.max(
    0,
    Math.round((parseIsoDayUtc(next.iso) - parseIsoDayUtc(isoDate)) / 86_400_000),
  );
  const currentName = isZh ? current.term.zh : current.term.en;
  const nextName = isZh ? next.term.zh : next.term.en;
  const shortNext = next.iso.slice(5);
  const hint = isTodayTerm
    ? (isZh ? `今日节气 · 下期 ${nextName} (${shortNext})` : `Today · Next ${nextName} (${shortNext})`)
    : (isZh ? `距 ${nextName} ${daysUntilNext} 天 (${shortNext})` : `${daysUntilNext}d to ${nextName} (${shortNext})`);

  return {
    currentTerm: currentName,
    nextTerm: nextName,
    isTodayTerm,
    daysUntilNext,
    nextTermDate: next.iso,
    hint,
  };
}

export function formatWeekdayLabel(isoDate: string, isZh: boolean): string {
  const noon = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(noon.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', { weekday: 'long' }).format(noon);
  } catch {
    return '';
  }
}
