const env = (k: string, d: string) => process.env[k] ?? d;
const num = (k: string, d: number) => Number(process.env[k] ?? d);

export const config = {
  role: env("ROLE", "api"), // api | gc
  port: num("PORT", 8080),
  databaseUrl: env("DATABASE_URL", "postgres://ruong:ruong@localhost:5432/ruong"),
  redisUrl: env("REDIS_URL", "redis://localhost:6379"),
  blockstoreUrl: env("BLOCKSTORE_URL", "http://localhost:9100"),
  // Path the browser uses to reach the block store (nginx forwards /blocks/).
  publicBlockPath: env("PUBLIC_BLOCK_PATH", "/blocks"),
  signingSecret: env("SIGNING_SECRET", "dev-secret-change-me"),
  tokenSecret: env("TOKEN_SECRET", "dev-token-secret"),
  linkTtlS: num("LINK_TTL_S", 900),
  keepVersions: num("KEEP_VERSIONS", 10),
  trashDays: num("TRASH_DAYS", 30),
  longPollS: num("LONG_POLL_S", 25),
  gcEveryS: num("GC_EVERY_S", 60),
  // A block younger than this is never collected: a client may have just
  // uploaded it and not committed the file yet.
  gcGraceS: num("GC_GRACE_S", 600),
};
