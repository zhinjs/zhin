import type { Locale } from 'zhin.js/i18n';
import { messages as t } from '../i18n.js';
import { asRecord, asString } from '../api.js';
import type { SixtySClient } from '../client.js';

export interface FuelPriceItem {
  readonly name: string;
  readonly priceDesc: string;
}

export interface FuelPriceData {
  readonly region: string;
  readonly items: readonly FuelPriceItem[];
  readonly trend: string;
}

export async function fetchFuelPriceData(
  client: SixtySClient,
  args: { province?: string },
  locale?: Locale,
): Promise<FuelPriceData> {
  const params: Record<string, string> | undefined = args.province
    ? { province: args.province }
    : undefined;
  const data = await client.fetch('/fuel-price', params, locale);
  const items: FuelPriceItem[] = [];
  if (Array.isArray(data.items)) {
    for (const raw of data.items as Record<string, unknown>[]) {
      items.push({
        name: String(raw.name ?? ''),
        priceDesc: String(raw.price_desc || t(locale)('fuelPrice', { price: String(raw.price) })),
      });
    }
  }
  const trend = data.trend ? asString(asRecord(data.trend).description) : '';
  return {
    region: data.region ? String(data.region) : '',
    items,
    trend,
  };
}

export function formatFuelPriceText(data: FuelPriceData, locale?: Locale): string {
  const lines = [t(locale)('fuel'), ''];
  if (data.region) lines.push(`📍 ${data.region}`);
  for (const item of data.items) {
    lines.push(`${item.name}: ${item.priceDesc}`);
  }
  if (data.trend) {
    lines.push('', `📊 ${data.trend}`);
  }
  return lines.join('\n');
}

export default async function (client: SixtySClient, args: { province?: string }, locale?: Locale): Promise<string> {
  return formatFuelPriceText(await fetchFuelPriceData(client, args, locale), locale);
}
