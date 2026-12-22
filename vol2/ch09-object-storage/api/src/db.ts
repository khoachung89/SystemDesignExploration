import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

// Metadata lives here; bytes live on the data nodes. Keeping them apart lets
// each side scale on its own: metadata by rows and queries, data by disks.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS buckets (
  id serial PRIMARY KEY,
  name text UNIQUE NOT NULL,
  versioning boolean NOT NULL DEFAULT false,
  durability text NOT NULL CHECK (durability IN ('replica3', 'ec4+2')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS objects (
  id bigserial PRIMARY KEY,
  bucket_id int NOT NULL REFERENCES buckets(id),
  key text NOT NULL,
  version_id text NOT NULL,
  is_latest boolean NOT NULL,
  delete_marker boolean NOT NULL DEFAULT false,
  size bigint NOT NULL DEFAULT 0,
  etag text NOT NULL DEFAULT '',
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  durability text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- At most one "latest" row per key. Listing a bucket walks this index in key order.
CREATE UNIQUE INDEX IF NOT EXISTS objects_latest ON objects (bucket_id, key) WHERE is_latest;
CREATE INDEX IF NOT EXISTS objects_versions ON objects (bucket_id, key, id DESC);
-- One row per chunk. placement[i] is the node holding copy i (replica3) or
-- shard i (ec4+2); '' means that copy or shard is missing and needs repair.
CREATE TABLE IF NOT EXISTS chunks (
  object_id bigint NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  seq int NOT NULL,
  chunk_id text NOT NULL,
  size int NOT NULL,
  placement text[] NOT NULL,
  PRIMARY KEY (object_id, seq)
);
CREATE INDEX IF NOT EXISTS chunks_id ON chunks (chunk_id);
CREATE TABLE IF NOT EXISTS uploads (
  upload_id text PRIMARY KEY,
  bucket_id int NOT NULL REFERENCES buckets(id),
  key text NOT NULL,
  content_type text NOT NULL,
  durability text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS upload_parts (
  upload_id text NOT NULL REFERENCES uploads(upload_id) ON DELETE CASCADE,
  part_no int NOT NULL,
  size bigint NOT NULL,
  etag text NOT NULL,
  chunks jsonb NOT NULL,      -- [{chunk_id, size, placement}]
  PRIMARY KEY (upload_id, part_no)
);
-- Chunks no longer referenced by any object. A background loop deletes them
-- from the nodes; a node that is down keeps its rows here until it is back.
CREATE TABLE IF NOT EXISTS gc_queue (
  id bigserial PRIMARY KEY,
  chunk_id text NOT NULL,
  durability text NOT NULL,
  placement text[] NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT now()
);
`;

export async function init() {
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(9100)");
    await c.query(SCHEMA);
  } finally {
    await c.query("SELECT pg_advisory_unlock(9100)");
    c.release();
  }
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
