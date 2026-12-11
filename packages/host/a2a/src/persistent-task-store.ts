/**
 * Pluggable persistent A2A TaskStore backed by BoundedTaskStore + an optional
 * DB/KV persistence adapter so in-flight, input-required, and recent tasks
 * survive process restarts.
 */
import type { ListTasksRequest, ListTasksResponse, Task } from '@a2a-js/sdk';
import type { ServerCallContext } from '@a2a-js/sdk/server';
import { BoundedTaskStore, type BoundedTaskStoreOptions } from './bounded-task-store.js';

export interface PersistedA2aTaskRecord {
  readonly key: string;
  readonly scope: string;
  readonly taskId: string;
  readonly task: Task;
  readonly savedAt: number;
  readonly terminal: boolean;
}

export interface A2aTaskPersistenceAdapter {
  get?(key: string): Promise<PersistedA2aTaskRecord | undefined> | PersistedA2aTaskRecord | undefined;
  set(key: string, record: PersistedA2aTaskRecord): Promise<void> | void;
  delete(key: string): Promise<void> | void;
  listAll(): Promise<readonly PersistedA2aTaskRecord[]> | readonly PersistedA2aTaskRecord[];
}

export interface A2aKvStoreLike {
  get(key: string): Promise<string | undefined> | string | undefined;
  set(key: string, value: string): Promise<void> | void;
  delete(key: string): Promise<void> | void;
  entries?(prefix?: string): Promise<Iterable<readonly [string, string]>> | Iterable<readonly [string, string]>;
  keys?(prefix?: string): Promise<Iterable<string>> | Iterable<string>;
}

export interface PersistentA2aTaskStoreOptions extends Omit<BoundedTaskStoreOptions, 'onEvict'> {
  readonly adapter?: A2aTaskPersistenceAdapter;
  readonly onPersistenceError?: (error: unknown) => void;
}

export function createInMemoryTaskPersistenceAdapter(
  backing = new Map<string, PersistedA2aTaskRecord>(),
): A2aTaskPersistenceAdapter {
  return {
    get: (key) => {
      const record = backing.get(key);
      return record ? structuredClone(record) : undefined;
    },
    set: (key, record) => {
      backing.set(key, structuredClone(record));
    },
    delete: (key) => {
      backing.delete(key);
    },
    listAll: () => [...backing.values()].map((record) => structuredClone(record)),
  };
}

export function createKvTaskPersistenceAdapter(
  kv: A2aKvStoreLike,
  prefix = 'a2a:task:',
): A2aTaskPersistenceAdapter {
  const fullKey = (key: string): string => `${prefix}${key}`;
  const parseRecord = (raw: string | undefined): PersistedA2aTaskRecord | undefined => {
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as PersistedA2aTaskRecord;
      if (parsed && typeof parsed === 'object' && parsed.task && typeof parsed.key === 'string') {
        return parsed;
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  return {
    async get(key) {
      return parseRecord(await kv.get(fullKey(key)));
    },
    async set(key, record) {
      await kv.set(fullKey(key), JSON.stringify(record));
    },
    async delete(key) {
      await kv.delete(fullKey(key));
    },
    async listAll() {
      const out: PersistedA2aTaskRecord[] = [];
      if (kv.entries) {
        const iter = await kv.entries(prefix);
        for (const [k, raw] of iter) {
          if (!k.startsWith(prefix)) continue;
          const record = parseRecord(raw);
          if (record) out.push(record);
        }
        return out;
      }
      if (kv.keys) {
        const keys = await kv.keys(prefix);
        for (const k of keys) {
          if (!k.startsWith(prefix)) continue;
          const record = parseRecord(await kv.get(k));
          if (record) out.push(record);
        }
        return out;
      }
      throw new Error('KV store adapter requires either entries(prefix) or keys(prefix) for restart hydration');
    },
  };
}

export class PersistentA2aTaskStore extends BoundedTaskStore {
  readonly #adapter?: A2aTaskPersistenceAdapter;
  readonly #onPersistenceError?: (error: unknown) => void;
  #hydrated = false;
  #hydratePromise?: Promise<number>;
  #hydratedOverCap = false;

  constructor(options: PersistentA2aTaskStoreOptions = {}) {
    super({
      ...options,
      onEvict: (keys) => {
        if (!options.adapter || keys.length === 0) return;
        for (const key of keys) {
          void Promise.resolve(options.adapter.delete(key)).catch((err) => {
            options.onPersistenceError?.(err);
          });
        }
      },
    });
    this.#adapter = options.adapter;
    this.#onPersistenceError = options.onPersistenceError;
    if (!this.#adapter) {
      this.#hydrated = true;
    }
  }

  get hydrated(): boolean {
    return this.#hydrated;
  }

  async hydrate(): Promise<number> {
    if (!this.#adapter) {
      this.#hydrated = true;
      return 0;
    }
    if (this.#hydrated) return 0;
    if (this.#hydratePromise) return this.#hydratePromise;

    const adapter = this.#adapter;
    const task = (async () => {
      const records = await adapter.listAll();
      const activeRecords: PersistedA2aTaskRecord[] = [];
      const expiredKeys: string[] = [];
      for (const record of records) {
        if (this.isExpired(record)) {
          expiredKeys.push(record.key);
          continue;
        }
        activeRecords.push(record);
      }
      // Seed terminal and oldest records first so active/newest records remain warm in the bounded cache.
      activeRecords.sort((a, b) => {
        if (a.terminal !== b.terminal) return a.terminal ? -1 : 1;
        return a.savedAt - b.savedAt;
      });
      for (const record of activeRecords) {
        this.seedEntry(record);
      }
      this.#hydratedOverCap = activeRecords.length > this.size;
      for (const key of expiredKeys) {
        await Promise.resolve(adapter.delete(key)).catch((err) => this.#onPersistenceError?.(err));
      }
      this.#hydrated = true;
      return this.size;
    })().catch((err) => {
      this.#hydratePromise = undefined;
      throw err;
    });

    this.#hydratePromise = task;
    return task;
  }

  override async load(taskId: string, context: ServerCallContext): Promise<Task | undefined> {
    await this.hydrate();
    const cached = await super.load(taskId, context);
    if (cached !== undefined) return cached;
    if (!this.#adapter) return undefined;

    const { key } = this.keyOf(taskId, context);
    let persisted: PersistedA2aTaskRecord | undefined;
    if (this.#adapter.get) {
      persisted = await this.#adapter.get(key);
    } else if (this.#hydratedOverCap) {
      const all = await this.#adapter.listAll();
      persisted = all.find((record) => record.key === key);
    }
    if (!persisted) return undefined;
    if (this.isExpired(persisted)) {
      await Promise.resolve(this.#adapter.delete(key)).catch((err) => this.#onPersistenceError?.(err));
      return undefined;
    }
    this.seedEntry(persisted);
    return structuredClone(persisted.task);
  }

  override async save(task: Task, context: ServerCallContext): Promise<void> {
    await this.hydrate();
    const saved = this.saveWithMeta(task, context);
    if (!this.#adapter) return;

    const record: PersistedA2aTaskRecord = {
      key: saved.key,
      scope: saved.scope,
      taskId: saved.task.id,
      task: saved.task,
      savedAt: saved.savedAt,
      terminal: saved.terminal,
    };
    await this.#adapter.set(saved.key, record);
    for (const evictedKey of saved.evictedKeys) {
      if (evictedKey !== saved.key) {
        await Promise.resolve(this.#adapter.delete(evictedKey)).catch((err) => this.#onPersistenceError?.(err));
      }
    }
  }

  override async list(params: ListTasksRequest, context: ServerCallContext): Promise<ListTasksResponse> {
    await this.hydrate();
    return super.list(params, context);
  }

  async delete(taskId: string, context: ServerCallContext): Promise<boolean> {
    await this.hydrate();
    const { key } = this.keyOf(taskId, context);
    const existed = this.deleteKey(key);
    if (this.#adapter) {
      await this.#adapter.delete(key);
    }
    return existed;
  }
}
