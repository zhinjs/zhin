import { createTranslator, type Locale } from 'zhin.js/i18n';
import {
  getRiddleById,
  type RiddleEntry,
  type RiddleType,
} from './riddle-provider.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export type { RiddleType };

export const RIDDLE_PREFIX = 'riddle';

export function normalizeAnswer(raw: string): string {
  return raw.trim().replace(/\s/g, '').replace(/[。.!！?？,，]/g, '');
}

export function answersFor(entry: RiddleEntry): string[] {
  const all = [entry.answer, ...(entry.aliases ?? [])];
  return [...new Set(all.map(normalizeAnswer))];
}

export function checkAnswer(entry: RiddleEntry, raw: string): boolean {
  const a = normalizeAnswer(raw);
  if (!a) return false;
  return answersFor(entry).some((x) => x === a);
}

export function typeLabel(type: RiddleType, locale?: Locale): string {
  return type === 'char' ? messages(locale)('text1') : messages(locale)('text2');
}

export { getRiddleById };

const messages = createTranslator({ "zh-CN": localeZhCN.engine, en: localeEn.engine });
