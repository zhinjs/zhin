import type { HubState } from '../src/hub.js';
import type { LinkSocket } from '../src/link.js';

export function memoryState(): HubState & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string) { return structuredClone(data.get(key)) as T | undefined; },
    async update<T>(key: string, updater: (current: T | undefined) => T | undefined) {
      const next = updater(structuredClone(data.get(key)) as T | undefined);
      // Same cap as the real PluginStateStore.
      if (next !== undefined && Buffer.byteLength(JSON.stringify(next)) >= 64 * 1024) throw new TypeError('state value exceeds 64 KiB');
      if (next === undefined) data.delete(key); else data.set(key, structuredClone(next));
      return next;
    },
  };
}

export class FakeSocket implements LinkSocket {
  readonly sent: Record<string, unknown>[] = [];
  closed: { code?: number; reason?: string } | undefined;
  #message = new Set<(data: string | Uint8Array) => void>();
  #close = new Set<(code: number, reason: string) => void>();
  send(data: string): void { this.sent.push(JSON.parse(data) as Record<string, unknown>); }
  close(code?: number, reason?: string): void {
    if (this.closed) return;
    this.closed = { code, reason };
    for (const listener of this.#close) listener(code ?? 1000, reason ?? '');
  }
  onMessage(listener: (data: string | Uint8Array) => void) { this.#message.add(listener); return () => this.#message.delete(listener); }
  onClose(listener: (code: number, reason: string) => void) { this.#close.add(listener); return () => this.#close.delete(listener); }
  /** Deliver a frame from PostDeck. */
  push(frame: unknown): void { for (const listener of this.#message) listener(JSON.stringify(frame)); }
  last(type: string): Record<string, unknown> | undefined { return [...this.sent].reverse().find(frame => frame.type === type); }
}

export const target = { endpoint: { adapter: 'sandbox', id: 'main' }, kind: 'private', id: 'owner' } as const;
export const group = { endpoint: { adapter: 'sandbox', id: 'main' }, kind: 'group', id: 'ops' } as const;

export function hello(extra: Record<string, unknown> = {}) {
  return { v: 1, type: 'hello', client: 'postdeck', version: '0.4.18', timezone: 'Asia/Shanghai',
    events: { nextSeq: 3, oldestUnacked: 1, dropped: 0 },
    platforms: [{ id: 'cnblogs', name: '博客园', login: 'logged-in', autoPublish: true }], ...extra };
}

export function eventFrame(id: string, extra: Record<string, unknown> = {}, seq = 1) {
  return { v: 1, type: 'event', seq, event: { id, kind: 'run.failed', level: 'normal', time: 1_797_310_812_000,
    platform: 'cnblogs', title: '标题', reason: '原因', ...extra } };
}

export const flush = () => new Promise(resolve => setTimeout(resolve, 0));
