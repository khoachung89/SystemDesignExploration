import { Redis } from "ioredis";
import { config } from "./config.js";

// Availability pages are read far more often than rooms are booked, so they are
// cached. Instead of finding and deleting every cached page for a hotel when
// its inventory changes, each hotel has a version number that is part of the
// cache key. Bumping it makes all old pages unreachable; they expire alone.
export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false });
redis.on("error", () => {});

const TTL_S = 60;

async function version(hotelId: number): Promise<string> {
  return (await redis.get(`inv:ver:${hotelId}`)) ?? "0";
}

export async function cached<T>(hotelId: number, key: string, load: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
  let full: string | null = null;
  try {
    full = `avail:${hotelId}:v${await version(hotelId)}:${key}`;
    const hit = await redis.get(full);
    if (hit) return { value: JSON.parse(hit) as T, hit: true };
  } catch {
    // Redis down: serve straight from the database.
  }
  const value = await load();
  if (full) redis.set(full, JSON.stringify(value), "EX", TTL_S).catch(() => {});
  return { value, hit: false };
}

export async function invalidate(hotelId: number): Promise<void> {
  await redis.incr(`inv:ver:${hotelId}`).catch(() => {});
}
