import { config } from "./config.js";
import { pool } from "./db.js";
import * as store from "./blockstore.js";

// Mark and sweep for blocks.
//  1. Purge files that sat in the trash longer than TRASH_DAYS.
//  2. Mark: every hash any kept version points to.
//  3. Sweep: delete stored blocks nobody points to, but only if older than
//     GC_GRACE_S. A fresh block may belong to an upload whose commit has not
//     arrived yet; deleting it would make that commit fail.
// An advisory lock makes sure only one collector runs at a time.
export async function collect(): Promise<{ ran: boolean; purged_files: number; stored: number; referenced: number; deleted: number; kept_young: number; ms: number }> {
  const t0 = Date.now();
  const c = await pool.connect();
  try {
    const got = await c.query("SELECT pg_try_advisory_lock(1516) AS ok");
    if (!got.rows[0].ok) return { ran: false, purged_files: 0, stored: 0, referenced: 0, deleted: 0, kept_young: 0, ms: 0 };
    try {
      const purged = await c.query("DELETE FROM files WHERE deleted_at < now() - make_interval(days => $1)", [config.trashDays]);
      // List blocks BEFORE reading references: a block uploaded and committed
      // in between is then either too young to delete or already referenced.
      const blocks = await store.list();
      const refs = await c.query("SELECT DISTINCT unnest(blocks) AS h FROM versions");
      const referenced = new Set<string>(refs.rows.map((r) => r.h));
      const orphans = blocks.filter((b) => !referenced.has(b.hash));
      const old = orphans.filter((b) => b.age_s >= config.gcGraceS).map((b) => b.hash);
      let deleted = 0;
      for (let i = 0; i < old.length; i += 1000) deleted += await store.remove(old.slice(i, i + 1000));
      return { ran: true, purged_files: purged.rowCount ?? 0, stored: blocks.length, referenced: referenced.size, deleted, kept_young: orphans.length - old.length, ms: Date.now() - t0 };
    } finally {
      await c.query("SELECT pg_advisory_unlock(1516)");
    }
  } finally {
    c.release();
  }
}

export async function runLoop(): Promise<never> {
  for (;;) {
    try {
      const r = await collect();
      if (r.ran) console.log(JSON.stringify({ gc: r }));
    } catch (e) {
      console.error("gc failed:", (e as Error).message);
    }
    await new Promise((res) => setTimeout(res, config.gcEveryS * 1000));
  }
}
