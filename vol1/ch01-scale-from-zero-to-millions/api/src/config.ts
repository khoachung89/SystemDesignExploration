import { hostname } from "node:os";

function env(key: string, def: string): string {
  const v = process.env[key];
  return v && v.length > 0 ? v : def;
}

function envSeconds(key: string, def: number): number {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? n : def;
}

const cacheUrl = env("CACHE_URL", "redis://localhost:6379");

export const config = {
  port: Number(env("PORT", "8080")),
  instance: env("INSTANCE_NAME", hostname()),
  primaryUrl: env("PRIMARY_DATABASE_URL", "postgres://app:app@localhost:5432/app"),
  replicaUrl: env("REPLICA_DATABASE_URL", ""),
  cacheUrl,
  // Sessions can live on their own Redis; by default they share the cache
  // instance (every session key has a TTL, and the cache evicts only keys
  // that have one, using volatile-lru).
  sessionUrl: env("SESSION_URL", cacheUrl),
  queueUrl: env("QUEUE_URL", "redis://localhost:6380"),
  corsOrigin: env("CORS_ORIGIN", "*"),
  listCacheTtl: envSeconds("LIST_CACHE_TTL_SECONDS", 30),
  itemCacheTtl: envSeconds("ITEM_CACHE_TTL_SECONDS", 60),
  sessionTtl: envSeconds("SESSION_TTL_SECONDS", 24 * 3600),
};

export type Config = typeof config;
