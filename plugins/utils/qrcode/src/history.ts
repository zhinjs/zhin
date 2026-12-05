import { randomUUID } from 'node:crypto';
import { definePluginStore, type Token } from 'zhin.js';
import { QR_HISTORY_LIMIT } from './constants.js';

export interface QrCodeHistoryItem {
  readonly id: string;
  readonly content: string;
  readonly size: number;
  /** ISO 8601 (UTC); the Console page shows it in the viewer's time zone. */
  readonly createdAt: string;
  readonly dataUrl: string;
  readonly [key: string]: string | number;
}


/**
 * Recent QR generations of this plugin instance, in memory: the chat command, the Agent tool and
 * the Console action record into the same list, so the page's count and table cover all of them.
 */
export class QrCodeHistory {
  readonly #items: QrCodeHistoryItem[] = [];

  record(content: string, size: number, dataUrl: string, now = new Date()): QrCodeHistoryItem {
    const entry: QrCodeHistoryItem = { id: randomUUID(), content, size, createdAt: now.toISOString(), dataUrl };
    this.#items.unshift(entry);
    if (this.#items.length > QR_HISTORY_LIMIT) this.#items.length = QR_HISTORY_LIMIT;
    return entry;
  }

  list(): readonly QrCodeHistoryItem[] {
    return [...this.#items];
  }

  get size(): number {
    return this.#items.length;
  }

  clear(): void {
    this.#items.length = 0;
  }
}

export const qrCodeHistoryStore = definePluginStore<QrCodeHistory>('zhin.qrcode.history', 'Recent QR code generations of this plugin');

/**
 * Records a generation made outside the Console (chat command, Agent tool). A caller without the
 * plugin's resources (a bare unit test, a context that cannot resolve the store) records nothing.
 */
export function recordQrGeneration(context: { use?<T>(token: Token<T>): T } | undefined, content: string, size: number, dataUrl: string): void {
  let history: QrCodeHistory | undefined;
  try {
    history = context?.use ? qrCodeHistoryStore.use(context as { use<T>(token: Token<T>): T }) : undefined;
  } catch {
    history = undefined;
  }
  history?.record(content, size, dataUrl);
}
