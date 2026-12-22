import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

// files    one row per path the user sees (plus trashed ones)
// versions every saved state of a file: an ordered list of block hashes
// changes  append-only journal per owner; clients sync by reading after a cursor
export async function migrate(): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(1515)");
    await c.query(`
      CREATE TABLE IF NOT EXISTS files (
        id          bigserial PRIMARY KEY,
        owner       text NOT NULL,
        path        text NOT NULL,
        version     int  NOT NULL,
        size        bigint NOT NULL,
        deleted_at  timestamptz,
        updated_at  timestamptz NOT NULL DEFAULT now(),
        updated_by  text NOT NULL DEFAULT ''
      );
      -- At most one live file per path; trashed files may share a path.
      CREATE UNIQUE INDEX IF NOT EXISTS files_live_path ON files (owner, path) WHERE deleted_at IS NULL;
      CREATE TABLE IF NOT EXISTS versions (
        file_id     bigint NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        version     int    NOT NULL,
        size        bigint NOT NULL,
        blocks      text[] NOT NULL,
        block_sizes int[]  NOT NULL,
        device      text   NOT NULL DEFAULT '',
        created_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (file_id, version)
      );
      CREATE INDEX IF NOT EXISTS versions_blocks ON versions USING gin (blocks);
      CREATE TABLE IF NOT EXISTS changes (
        seq      bigserial PRIMARY KEY,
        owner    text   NOT NULL,
        file_id  bigint NOT NULL,
        path     text   NOT NULL,
        kind     text   NOT NULL,       -- put | delete | undelete | move | conflict
        version  int    NOT NULL,
        device   text   NOT NULL DEFAULT '',
        at       timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS changes_owner_seq ON changes (owner, seq);
    `);
  } finally {
    await c.query("SELECT pg_advisory_unlock(1515)").catch(() => {});
    c.release();
  }
}
