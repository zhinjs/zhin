import type { Locale } from 'zhin.js/i18n';
import { messages as t } from '../i18n.js';
import { asArray, asRecord } from '../api.js';
import type { SixtySClient } from '../client.js';

export interface GoldMetalItem {
  readonly name: string;
  readonly price: string;
  readonly unit: string;
  readonly symbol: string;
}

export interface GoldPriceData {
  readonly date: string;
  readonly metals: readonly GoldMetalItem[];
  readonly fallbackPrice?: string;
}

export async function fetchGoldPriceData(client: SixtySClient, locale?: Locale): Promise<GoldPriceData> {
  const data = await client.fetch('/gold-price', undefined, locale);
  const metals: GoldMetalItem[] = [];
  for (const item of asArray(data.metals)) {
    const row = asRecord(item);
    const name = String(row.name || t(locale)('goldName'));
    const price = String(row.today_price || row.sell_price || row.price || 'N/A');
    const unit = String(row.unit || t(locale)('goldUnit'));
    if (price !== 'N/A') {
      metals.push({ name, price, unit, symbol: currencySymbol(unit) });
    }
  }
  return {
    date: data.date ? String(data.date) : '',
    metals,
    ...(metals.length === 0 && data.price ? { fallbackPrice: String(data.price) } : {}),
  };
}

export function formatGoldPriceText(data: GoldPriceData, locale?: Locale): string {
  const lines = [t(locale)('gold'), ''];
  if (data.date) lines.push(`📅 ${data.date}`);
  if (data.metals.length > 0) {
    lines.push('');
    for (const item of data.metals) {
      lines.push(`${item.name}: ${item.symbol}${item.price} ${item.unit}`);
    }
  } else if (data.fallbackPrice) {
    lines.push(t(locale)('goldPrice', { price: data.fallbackPrice }));
  }
  return lines.join('\n');
}

export default async function (client: SixtySClient, locale?: Locale): Promise<string> {
  return formatGoldPriceText(await fetchGoldPriceData(client, locale), locale);
}

/**
 * The symbol matching the unit the API returns (#1250 60s-gold-currency-mixed): `$` for US
 * dollars, `¥` for yuan, none for anything else (the unit already names the currency).
 */
export function currencySymbol(unit: string): string {
  if (/美元|USD|US\$/iu.test(unit)) return '$';
  if (/港元|港币|HKD|日元|JPY|欧元|EUR|英镑|GBP/iu.test(unit)) return '';
  if (/元|CNY|RMB|人民币/iu.test(unit)) return '¥';
  return '';
}
