import { randomUUID } from 'node:crypto';
import { definePluginStore, getLogger, type Token } from 'zhin.js';
import { QR_HISTORY_LIMIT } from './constants.js';

/** Where a QR code was generated. */
export type QrCodeSource = 'console' | 'command' | 'agent';

export interface QrCodeHistoryItem {
  readonly id: string;
  readonly source: QrCodeSource;
  /**
   * The encoded text, only for Console generations. Chat and Agent generations may come from any
   * private or group conversation, and the page is readable with `qrcode:read`: they keep `''`.
   */
  readonly content: string;
  readonly size: number;
  /** ISO 8601 (UTC); the Console page shows it in the viewer's time zone. */
  readonly createdAt: string;
  readonly [key: string]: string | number;
}

const logger = getLogger('qrcode');

/**
 * Recent QR generations of this plugin instance, in memory (no image bytes): the chat command, the
 * Agent tool and the Console action record into the same list, so the page's count and table cover
 * all of them.
 */
export class QrCodeHistory {
  readonly #items: QrCodeHistoryItem[] = [];

  record(source: QrCodeSource, content: string, size: number, now = new Date()): QrCodeHistoryItem {
    const entry: QrCodeHistoryItem = {
      id: randomUUID(), source, content: source === 'console' ? content : '', size, createdAt: now.toISOString(),
    };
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
 * Records a chat or Agent generation (metadata only). A caller without the plugin's resources (a
 * bare unit test, a context that cannot resolve the store) records nothing and logs it at debug.
 */
export function recordQrGeneration(context: { use?<T>(token: Token<T>): T } | undefined, source: Exclude<QrCodeSource, 'console'>, size: number): void {
  let history: QrCodeHistory | undefined;
  try {
    history = context?.use ? qrCodeHistoryStore.use(context as { use<T>(token: Token<T>): T }) : undefined;
  } catch (error) {
    logger.debug(`qrcode history store unavailable (${source}): ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (!history) {
    logger.debug(`qrcode history store unavailable (${source}): no resource context`);
    return;
  }
  history.record(source, '', size);
}
