import { randomBytes } from "node:crypto";
import { Redis } from "ioredis";

function client(url: string): Redis {
  const r = new Redis(url, {
    connectTimeout: 2000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: false,
  });
  r.on("error", () => {}); // reconnects on its own; callers handle failures
  return r;
}

// Cache keys. The worker deletes the same keys, keep worker/worker.py in sync.
export const KEY_POST_LIST = "cache:posts:latest";
export const postKey = (id: number) => `cache:post:${id}`;
const KEY_HITS = "stats:cache:hits";
const KEY_MISSES = "stats:cache:misses";

/**
 * Cache-aside (lazy loading): look in Redis first; on a miss load from the
 * database and store the result with a TTL. Any Redis error falls through to
 * the database, so the cache speeds things up but is never a single point of
 * failure. Hit/miss counters live in Redis so every replica sees one total.
 */
export class Cache {
  readonly redis: Redis;
  constructor(url: string) {
    this.redis = client(url);
  }

  async getOrLoad<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
    let raw: string | null = null;
    let redisOk = true;
    try {
      raw = await this.redis.get(key);
    } catch {
      redisOk = false;
    }
    if (raw !== null) {
      this.redis.incr(KEY_HITS).catch(() => {});
      return { value: JSON.parse(raw) as T, hit: true };
    }
    const value = await load();
    if (redisOk && value !== null && value !== undefined) {
      this.redis.incr(KEY_MISSES).catch(() => {});
      this.redis.set(key, JSON.stringify(value), "EX", ttlSeconds).catch(() => {});
    }
    return { value, hit: false };
  }

  async invalidate(...keys: string[]) {
    await this.redis.del(...keys).catch(() => {});
  }

  async stats() {
    try {
      const [h, m] = await this.redis.mget(KEY_HITS, KEY_MISSES);
      return { status: "up", hits: Number(h ?? 0), misses: Number(m ?? 0) };
    } catch {
      return { status: "down", hits: 0, misses: 0 };
    }
  }
}

/**
 * Login state lives in a shared store, not in the memory of one API process.
 * That is what makes the web tier stateless: a user who logged in through
 * replica A is recognised by replica B.
 */
export class Sessions {
  private redis: Redis;
  constructor(url: string, private ttlSeconds: number) {
    this.redis = client(url);
  }

  async create(name: string): Promise<string> {
    const token = randomBytes(24).toString("hex");
    await this.redis.set(`session:${token}`, name, "EX", this.ttlSeconds);
    return token;
  }

  async lookup(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    return this.redis.get(`session:${token}`);
  }
}

// The message queue is a Redis Stream on its own Redis instance. Workers read
// it through a consumer group: a message stays "pending" until a worker ACKs
// it, and a crashed worker's messages are claimed by another worker
// (at-least-once delivery).
export const STREAM_POST_CREATED = "stream:posts.created";
export const CONSUMER_GROUP = "post-workers";

export class Queue {
  private redis: Redis;
  constructor(url: string) {
    this.redis = client(url);
  }

  async publishPostCreated(postId: number) {
    // MAXLEN ~ keeps the stream bounded.
    await this.redis.xadd(STREAM_POST_CREATED, "MAXLEN", "~", "10000", "*", "post_id", String(postId));
  }

  async stats() {
    try {
      const length = await this.redis.xlen(STREAM_POST_CREATED);
      let pending = 0;
      try {
        const p = (await this.redis.xpending(STREAM_POST_CREATED, CONSUMER_GROUP)) as [number, ...unknown[]];
        pending = Number(p[0] ?? 0);
      } catch {
        // group not created yet: no worker has started
      }
      return { status: "up", length, pending };
    } catch {
      return { status: "down", length: 0, pending: 0 };
    }
  }
}
