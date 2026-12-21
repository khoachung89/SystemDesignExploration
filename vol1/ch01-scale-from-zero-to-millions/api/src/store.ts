import pg from "pg";

// Post is the only entity of the sample: a short message on a shared board.
export interface Post {
  id: number;
  author: string;
  content: string;
  status: "pending" | "processed";
  word_count: number | null;
  created_at: string;
  processed_at: string | null;
}

// Where the data of a response came from (sent as the X-Data-Source header).
export type DataSource = "primary" | "replica" | "primary-fallback" | "cache";

const COLUMNS = `id::int AS id, author, content, status, word_count, created_at, processed_at`;

function makePool(url: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 30000,
  });
  // A broken idle connection must not crash the process.
  pool.on("error", () => {});
  return pool;
}

/**
 * Store splits database traffic: every write goes to the primary, reads go to
 * the replica. If the replica is missing or down, reads fall back to the
 * primary so the site keeps working, just with more load on one node.
 */
export class Store {
  private primary: pg.Pool;
  private replica: pg.Pool | null;

  constructor(primaryUrl: string, replicaUrl: string) {
    this.primary = makePool(primaryUrl);
    this.replica = replicaUrl ? makePool(replicaUrl) : null;
  }

  private async read<T>(fn: (db: pg.Pool) => Promise<T>): Promise<[T, DataSource]> {
    if (!this.replica) return [await fn(this.primary), "primary"];
    try {
      return [await fn(this.replica), "replica"];
    } catch {
      return [await fn(this.primary), "primary-fallback"];
    }
  }

  async createPost(author: string, content: string): Promise<Post> {
    const r = await this.primary.query<Post>(
      `INSERT INTO posts (author, content) VALUES ($1, $2) RETURNING ${COLUMNS}`,
      [author, content],
    );
    return r.rows[0];
  }

  async getPost(id: number): Promise<[Post | null, DataSource]> {
    return this.read(async (db) => {
      const r = await db.query<Post>(`SELECT ${COLUMNS} FROM posts WHERE id = $1`, [id]);
      return r.rows[0] ?? null;
    });
  }

  async listPosts(limit: number): Promise<[Post[], DataSource]> {
    return this.read(async (db) => {
      const r = await db.query<Post>(`SELECT ${COLUMNS} FROM posts ORDER BY id DESC LIMIT $1`, [limit]);
      return r.rows;
    });
  }

  /** Health of both nodes plus replication lag, for /api/info. */
  async status() {
    const out: { primary: string; replica: string; replica_lag_seconds?: number } = {
      primary: "up",
      replica: this.replica ? "up" : "not configured",
    };
    try {
      await this.primary.query("SELECT 1");
    } catch {
      out.primary = "down";
    }
    if (this.replica) {
      try {
        // NULL on a replica that has not replayed anything yet, hence COALESCE.
        const r = await this.replica.query<{ lag: number }>(
          `SELECT COALESCE(EXTRACT(EPOCH FROM now() - pg_last_xact_replay_timestamp()), 0)::float8 AS lag`,
        );
        out.replica_lag_seconds = Number(r.rows[0].lag.toFixed(3));
      } catch {
        out.replica = "down";
      }
    }
    return out;
  }

  async close() {
    await this.primary.end();
    await this.replica?.end();
  }
}
