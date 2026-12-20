import Redis from 'ioredis';
import { env } from '../config/env';

/** Minimal cache contract so Redis and the in-memory fallback are interchangeable. */
export interface Cache {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /** Atomically increments a counter; used as a version stamp for list caches. */
  incr(key: string): Promise<number>;
  getCounter(key: string): Promise<number>;
  clear(): Promise<void>;
}

export class MemoryCache implements Cache {
  private store = new Map<string, { value: string; expiresAt: number }>();
  private counters = new Map<string, number>();

  constructor(private maxEntries = 5000) {}

  async get<T>(key: string): Promise<T | null> {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
      this.store.delete(key);
      return null;
    }
    return JSON.parse(hit.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (this.store.size >= this.maxEntries) {
      // Evict the oldest entry (Map preserves insertion order).
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value: JSON.stringify(value), expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(...keys: string[]): Promise<void> {
    keys.forEach((k) => this.store.delete(k));
  }

  async incr(key: string): Promise<number> {
    const n = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, n);
    return n;
  }

  async getCounter(key: string): Promise<number> {
    return this.counters.get(key) ?? 0;
  }

  async clear(): Promise<void> {
    this.store.clear();
    this.counters.clear();
  }
}

export class RedisCache implements Cache {
  private redis: Redis;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
    this.redis.on('error', (e) => console.error('[redis]', e.message));
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(`eventful:${key}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null; // cache failures must never break requests
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(`eventful:${key}`, JSON.stringify(value), 'EX', ttlSeconds);
    } catch {
      /* ignore */
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (!keys.length) return;
    try {
      await this.redis.del(...keys.map((k) => `eventful:${k}`));
    } catch {
      /* ignore */
    }
  }

  async incr(key: string): Promise<number> {
    try {
      return await this.redis.incr(`eventful:${key}`);
    } catch {
      return Date.now();
    }
  }

  async getCounter(key: string): Promise<number> {
    try {
      return Number((await this.redis.get(`eventful:${key}`)) ?? 0);
    } catch {
      return Date.now();
    }
  }

  async clear(): Promise<void> {
    /* intentionally not flushing a shared Redis instance */
  }
}

export const cache: Cache = env.redisUrl ? new RedisCache(env.redisUrl) : new MemoryCache();

/**
 * Cache-aside helper: return the cached value or compute, store and return it.
 */
export async function remember<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
  const hit = await cache.get<T>(key);
  if (hit !== null) return hit;
  const value = await loader();
  await cache.set(key, value, ttlSeconds);
  return value;
}

/** Cache keys in one place. List/analytics caches are versioned, so a write just bumps the version. */
export const keys = {
  event: (id: string) => `event:${id}`,
  eventsVersion: 'events:version',
  creatorVersion: (creatorId: string) => `creator:${creatorId}:version`,
};
