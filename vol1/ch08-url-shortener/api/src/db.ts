import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://short:short@localhost:5432/short",
  max: Number(process.env.PG_POOL ?? 10),
});

// Runs once per start; the advisory lock keeps two replicas from racing.
export async function migrate(): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(808)");
    await c.query(`
      CREATE TABLE IF NOT EXISTS links (
        code        text PRIMARY KEY,
        url         text NOT NULL,
        url_hash    bytea NOT NULL,
        strategy    text NOT NULL,           -- counter | hash | alias
        redirect    smallint NOT NULL,       -- 301 | 302
        dedup       boolean NOT NULL,        -- plain link that later requests may reuse
        lab         boolean NOT NULL DEFAULT false,
        created_at  timestamptz NOT NULL DEFAULT now(),
        expires_at  timestamptz,
        clicks      bigint NOT NULL DEFAULT 0
      );
      -- One plain link per (url, redirect type, strategy): asking twice returns the same code.
      CREATE UNIQUE INDEX IF NOT EXISTS links_dedup
        ON links (url_hash, redirect, strategy) WHERE dedup;
      CREATE INDEX IF NOT EXISTS links_recent ON links (created_at DESC) WHERE NOT lab;
      CREATE INDEX IF NOT EXISTS links_expiry ON links (expires_at) WHERE expires_at IS NOT NULL;

      -- The counter strategy takes blocks of 100 values per call.
      CREATE SEQUENCE IF NOT EXISTS link_counter INCREMENT BY 100 START WITH 1;

      -- Filled by the click worker from the Redis stream.
      CREATE TABLE IF NOT EXISTS click_minute (
        code    text NOT NULL,
        minute  timestamptz NOT NULL,
        n       bigint NOT NULL,
        PRIMARY KEY (code, minute)
      );
      CREATE TABLE IF NOT EXISTS click_referrer (
        code      text NOT NULL,
        referrer  text NOT NULL,
        n         bigint NOT NULL,
        PRIMARY KEY (code, referrer)
      );
    `);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export type LinkRow = {
  code: string;
  url: string;
  strategy: string;
  redirect: number;
  created_at: Date;
  expires_at: Date | null;
  clicks: string;
};
