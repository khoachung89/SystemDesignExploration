import { Redis } from "ioredis";
import type { Channel } from "./templates.js";

export const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: 2 });

export const stream = (c: Channel) => `nq:${c}`;
export const dlq = (c: Channel) => `dlq:${c}`;
export const GROUP = "senders";
export const DELAYED = "nq:delayed";   // ZSET: score = due time (ms), member = "channel:id"

export async function enqueue(channel: Channel, id: number | string): Promise<void> {
  await redis.xadd(stream(channel), "*", "id", String(id));
}

export async function later(channel: Channel, id: number | string, dueMs: number): Promise<void> {
  await redis.zadd(DELAYED, dueMs, `${channel}:${id}`);
}

// Moves due items from the delayed set to their streams in one step, so two
// workers running the scheduler never move the same item twice.
const PROMOTE = `
local due = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
for _, m in ipairs(due) do
  redis.call('ZREM', KEYS[1], m)
  local sep = string.find(m, ':')
  redis.call('XADD', 'nq:' .. string.sub(m, 1, sep - 1), '*', 'id', string.sub(m, sep + 1))
end
return #due`;

export async function promoteDue(now = Date.now(), limit = 200): Promise<number> {
  return (await redis.eval(PROMOTE, 1, DELAYED, now, limit)) as number;
}

export async function ensureGroups(channels: Channel[]): Promise<void> {
  for (const c of channels) {
    try {
      await redis.xgroup("CREATE", stream(c), GROUP, "0", "MKSTREAM");
    } catch (e) {
      if (!String(e).includes("BUSYGROUP")) throw e;
    }
  }
}

// ---- per-user frequency cap: at most N notifications of a category per hour ----
export const CAPS: Partial<Record<string, number>> = { marketing: 2, social: 10 };

/** True when the user may get one more; counts it if so. */
export async function underCap(userId: number, channel: Channel, category: string, now = Date.now()): Promise<boolean> {
  const cap = CAPS[category];
  if (cap === undefined) return true; // security and transactional are never capped
  const key = `cap:${userId}:${channel}:${category}:${Math.floor(now / 3_600_000)}`;
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, 3700);
  return n <= cap;
}

// ---- our own send rate per channel, shared by every worker ----
// Providers publish a rate limit; sending faster only earns 429s and wasted retries.
export const SEND_RATE = "nq:send_rate"; // HASH channel -> messages per second (0 = no limit)

const TAKE_SLOT = `
local limit = tonumber(redis.call('HGET', KEYS[1], ARGV[1]) or '0')
if limit <= 0 then return 0 end
local key = 'nq:rate:' .. ARGV[1] .. ':' .. ARGV[2]
local n = redis.call('INCR', key)
if n == 1 then redis.call('PEXPIRE', key, 2000) end
if n <= limit then return 0 end
return 1000 - tonumber(ARGV[3])`;

/** Waits until this channel may send one more message this second. */
export async function waitForSlot(channel: Channel): Promise<void> {
  for (;;) {
    const now = Date.now();
    const wait = (await redis.eval(TAKE_SLOT, 1, SEND_RATE, channel, Math.floor(now / 1000), now % 1000)) as number;
    if (wait <= 0) return;
    await new Promise((r) => setTimeout(r, wait + Math.random() * 20));
  }
}
