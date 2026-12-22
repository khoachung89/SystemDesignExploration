const env = (k: string, d: string) => process.env[k] ?? d;

export const PORT = Number(env("PORT", "8080"));
export const REDIS_URL = env("REDIS_URL", "redis://127.0.0.1:6379/0");
// Pub/sub runs on its own Redis nodes, spread by consistent hashing.
export const PUBSUB_URLS = env("PUBSUB_URLS", "redis://127.0.0.1:6379/0").split(",").map((s) => s.trim()).filter(Boolean);
export const API_URL = env("API_URL", "http://127.0.0.1:8000");
export const SECRET = env("SIGNING_SECRET", "change-me-in-real-life");
export const REPLICA = env("HOSTNAME", "gateway");
export const LOC_TTL_S = Number(env("LOC_TTL_S", "600")); // a friend unseen this long is offline
export const MIN_UPDATE_MS = Number(env("MIN_UPDATE_MS", "1000")); // per-connection location rate limit
export const DEFAULT_RADIUS_M = Number(env("DEFAULT_RADIUS_M", "5000"));
export const MAX_RADIUS_M = 50_000;
export const HISTORY_STREAM = "loc:history";
export const HISTORY_MAXLEN = Number(env("HISTORY_MAXLEN", "500000"));
