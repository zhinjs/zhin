import { randomUUID } from 'node:crypto';
import { definePluginStore, getLogger, type Token } from 'zhin.js';
import { QR_HISTORY_LIMIT } from './constants.js';

/** Where a QR code was generated. */
export type QrCodeSource = 'console' | 'command' | 'agent';

interface QrCodeHistoryFields {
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

/**
 * One recent generation. Only a Console generation carries its image (`dataUrl`,
 * `data:image/png;base64,…`) for the page's preview column: the image encodes the content, so chat
 * and Agent generations keep no image bytes at all (the key is absent).
 */
export type QrCodeHistoryItem = QrCodeHistoryFields & (
  | { readonly source: 'console'; readonly dataUrl: string }
  | { readonly source: Exclude<QrCodeSource, 'console'> }
);

const logger = getLogger('qrcode');

/**
 * Recent QR generations of this plugin instance, in memory (at most {@link QR_HISTORY_LIMIT}; only
 * Console generations keep their image): the chat command, the Agent tool and the Console action
 * record into the same list, so the page's count and table cover all of them.
 */
export class QrCodeHistory {
  readonly #items: QrCodeHistoryItem[] = [];
  /** Bumped by {@link clear}: a generation started before a clear never records after it. */
  #generation = 0;

  /** The clear generation a generation starts in; pass it to {@link record}. */
  get generation(): number {
    return this.#generation;
  }

  /**
   * Records a finished generation; `undefined` (nothing recorded) when the list was cleared after
   * the generation started (`startedIn` is the {@link generation} read before generating).
   */
  record(
    source: QrCodeSource,
    content: string,
    size: number,
    startedIn = this.#generation,
    options: { readonly dataUrl?: string; readonly now?: Date } = {},
  ): QrCodeHistoryItem | undefined {
    if (startedIn !== this.#generation) return undefined;
    const base = { id: randomUUID(), size, createdAt: (options.now ?? new Date()).toISOString() };
    const entry: QrCodeHistoryItem = source === 'console'
      ? { ...base, source, content, dataUrl: options.dataUrl ?? '' }
      : { ...base, source, content: '' };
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
    this.#generation += 1;
    this.#items.length = 0;
  }
}

export const qrCodeHistoryStore = definePluginStore<QrCodeHistory>('zhin.qrcode.history', 'Recent QR code generations of this plugin');

/** A started chat or Agent generation; `record` adds it to the list unless it was cleared meanwhile. */
export interface PendingQrGeneration {
  record(size: number): void;
}

/**
 * Starts a chat or Agent generation record (metadata only): call before generating, then `record`.
 * A caller without the plugin's resources (a bare unit test, a context that cannot resolve the store)
 * records nothing and logs it at debug.
 */
export function beginQrGeneration(context: { use?<T>(token: Token<T>): T } | undefined, source: Exclude<QrCodeSource, 'console'>): PendingQrGeneration {
  let history: QrCodeHistory | undefined;
  try {
    history = context?.use ? qrCodeHistoryStore.use(context as { use<T>(token: Token<T>): T }) : undefined;
    if (!history) logger.debug(`qrcode history store unavailable (${source}): no resource context`);
  } catch (error) {
    logger.debug(`qrcode history store unavailable (${source}): ${error instanceof Error ? error.message : String(error)}`);
  }
  const startedIn = history?.generation;
  return { record: (size) => { if (history) history.record(source, '', size, startedIn); } };
}
