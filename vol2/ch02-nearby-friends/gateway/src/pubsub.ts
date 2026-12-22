// Channel "loc:<user>" carries that user's location updates. Every gateway
// subscribes only to the channels of friends of the users connected to it,
// counting how many local connections need each channel.
import { Redis } from "ioredis";
import { Ring } from "./ring.ts";

type Handler = (channel: string, message: string) => void;

// A channel nobody publishes to. Every subscriber connection keeps it, so the
// connection never drops to zero channels. Without it, an UNSUBSCRIBE that
// empties the connection and a SUBSCRIBE sent right after it can race inside
// the client library, and the new subscription is silently lost.
const ANCHOR = "gw:anchor";

class Shard {
  readonly pub: Redis;
  readonly sub: Redis;
  channels = 0;
  // Subscribe/unsubscribe calls on one connection run strictly one after another.
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly url: string, onMessage: Handler) {
    this.pub = new Redis(url, { maxRetriesPerRequest: 2 });
    this.sub = new Redis(url, { maxRetriesPerRequest: null });
    this.sub.on("message", (ch: string, msg: string) => {
      if (ch !== ANCHOR) onMessage(ch, msg);
    });
    this.run(() => this.sub.subscribe(ANCHOR));
  }
  run<T>(op: () => Promise<T>): Promise<T> {
    const next = this.queue.then(op, op);
    this.queue = next.catch(() => {});
    return next;
  }
}

export class PubSub {
  private shards: Shard[];
  private ring: Ring<Shard>;
  private refs = new Map<string, number>();

  constructor(urls: string[], onMessage: Handler) {
    this.shards = urls.map((u) => new Shard(u, onMessage));
    this.ring = new Ring(this.shards.map((s) => ({ key: s.url, node: s })));
  }

  shardOf(channel: string): string {
    return this.ring.get(channel).url;
  }

  publish(channel: string, message: string): Promise<number> {
    return this.ring.get(channel).pub.publish(channel, message);
  }

  /** Increase the local count; only the first one talks to Redis. */
  async acquire(channels: string[]): Promise<void> {
    const fresh = new Map<Shard, string[]>();
    for (const ch of channels) {
      const n = this.refs.get(ch) ?? 0;
      this.refs.set(ch, n + 1);
      if (n === 0) {
        const s = this.ring.get(ch);
        fresh.set(s, [...(fresh.get(s) ?? []), ch]);
      }
    }
    await Promise.all(
      [...fresh].map(async ([s, chs]) => {
        await s.run(() => s.sub.subscribe(...chs));
        s.channels += chs.length;
      }),
    );
  }

  async release(channels: string[]): Promise<void> {
    const gone = new Map<Shard, string[]>();
    for (const ch of channels) {
      const n = (this.refs.get(ch) ?? 0) - 1;
      if (n > 0) {
        this.refs.set(ch, n);
        continue;
      }
      this.refs.delete(ch);
      const s = this.ring.get(ch);
      gone.set(s, [...(gone.get(s) ?? []), ch]);
    }
    await Promise.all(
      [...gone].map(async ([s, chs]) => {
        await s.run(() => s.sub.unsubscribe(...chs));
        s.channels -= chs.length;
      }),
    );
  }

  stats() {
    return {
      channels: this.refs.size,
      shards: this.shards.map((s) => ({ url: s.url.replace(/\/\/.*@/, "//"), channels: s.channels })),
    };
  }

  async ping(): Promise<boolean> {
    try {
      await Promise.all(this.shards.map((s) => s.pub.ping()));
      return true;
    } catch {
      return false;
    }
  }
}
