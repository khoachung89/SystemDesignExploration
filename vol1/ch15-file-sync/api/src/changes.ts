import { Redis } from "ioredis";
import { config } from "./config.js";

// Long-poll hub. Every API replica subscribes to one Redis channel. When any
// replica commits a change it publishes the owner's name; every replica then
// wakes the requests it is holding for that owner. The change itself is read
// from the changes table, so a missed wake-up costs at most one poll timeout.

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const sub = new Redis(config.redisUrl);
const waiters = new Map<string, Set<() => void>>();
const CHANNEL = "ruong:changes";

sub.subscribe(CHANNEL).catch((e) => console.error("subscribe failed", e));
sub.on("message", (_ch, owner: string) => {
  const set = waiters.get(owner);
  if (!set) return;
  waiters.delete(owner);
  for (const wake of set) wake();
});

export async function announce(owner: string): Promise<void> {
  await redis.publish(CHANNEL, owner).catch(() => {});
}

/** Resolves when a change for owner is announced, or after timeoutMs. */
export function waitFor(owner: string, timeoutMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let set = waiters.get(owner);
    if (!set) waiters.set(owner, (set = new Set()));
    const done = () => {
      clearTimeout(timer);
      set!.delete(done);
      if (set!.size === 0 && waiters.get(owner) === set) waiters.delete(owner);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    signal.addEventListener("abort", done, { once: true });
    set.add(done);
  });
}

export function waiting(): number {
  let n = 0;
  for (const s of waiters.values()) n += s.size;
  return n;
}
