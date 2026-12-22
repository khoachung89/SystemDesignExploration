// All settings come from environment variables so the same image runs in
// docker compose, Kubernetes and on a laptop.
function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

export type Strategy = "naive" | "pessimistic" | "optimistic" | "atomic";
export const STRATEGIES: Strategy[] = ["naive", "pessimistic", "optimistic", "atomic"];

export const config = {
  port: Number(env("PORT", "8080")),
  // One PostgreSQL URL per shard. A hotel lives on shard hotel_id % N.
  shardUrls: env("SHARD_URLS", "postgresql://hotel:hotel@localhost:5432/hotel_s0,postgresql://hotel:hotel@localhost:5432/hotel_s1")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  redisUrl: env("REDIS_URL", "redis://localhost:6379/0"),
  paymentUrl: env("PAYMENT_URL", "http://localhost:8090"),
  payTimeoutMs: Number(env("PAY_TIMEOUT_MS", "2000")),
  // Sell up to this many percent above the real room count, as hotels do to
  // cover no-shows. 10 rooms at 10% means at most 11 bookings per night.
  overbookPct: Number(env("OVERBOOK_PCT", "10")),
  defaultStrategy: env("INVENTORY_STRATEGY", "atomic") as Strategy,
  // Unpaid bookings hold rooms; after this long the sweeper gives them back.
  pendingTtlS: Number(env("PENDING_TTL_S", "120")),
  sweepEveryMs: Number(env("SWEEP_EVERY_MS", "5000")),
  // How many days ahead inventory exists. Bookings beyond it are refused.
  horizonDays: Number(env("HORIZON_DAYS", "120")),
  // Pause between "read" and "write" in the naive strategy, to make the race
  // easy to see. Real code has a gap like this too (network, other work).
  naiveGapMs: Number(env("NAIVE_GAP_MS", "5")),
  poolSize: Number(env("POOL_SIZE", "20")),
  instance: env("HOSTNAME", "local"),
};
