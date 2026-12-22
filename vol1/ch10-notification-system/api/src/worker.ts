import { hostname } from "node:os";
import { pool, SCHEMA, event } from "./db.js";
import { redis, stream, dlq, GROUP, ensureGroups, later, promoteDue, waitForSlot } from "./queue.js";
import { backoffMs, classify, MAX_ATTEMPTS } from "./backoff.js";
import { CHANNELS, type Channel } from "./templates.js";

const PROVIDERS_URL = process.env.PROVIDERS_URL ?? "http://localhost:8090";
const NAME = process.env.NODE_NAME ?? hostname();
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 4);
const SEND_TIMEOUT_MS = Number(process.env.SEND_TIMEOUT_MS ?? 3000);
let stopping = false;

/** One message: load, send, record the outcome. Returns when the stream entry can be acked. */
async function handle(channel: Channel, id: string): Promise<void> {
  // Claim the row. Only a row waiting to be sent is taken, so a duplicate stream
  // entry does nothing. A row stuck in 'sending' for 25 s belongs to a worker that
  // crashed mid-send: take it over. If that worker did reach the provider, the
  // idempotency key below stops the second send.
  const claim = await pool.query(
    `UPDATE notifications SET status = 'sending', attempts = attempts + 1, updated_at = now()
     WHERE id = $1 AND (status IN ('queued','retrying','scheduled')
                        OR (status = 'sending' AND updated_at < now() - interval '25 seconds'))
     RETURNING *`, [id]);
  if (claim.rowCount === 0) return;
  const n = claim.rows[0];

  let status = 0;
  let detail = "";
  let providerId: string | null = null;
  let retryAfterS = 0;
  await waitForSlot(channel);
  try {
    const r = await fetch(`${PROVIDERS_URL}/${channel}/send`, {
      method: "POST",
      // The notification id doubles as the idempotency key at the provider, so a
      // retry after a timeout cannot make the phone buzz twice.
      headers: { "content-type": "application/json", "idempotency-key": `n-${n.id}` },
      body: JSON.stringify({ to: n.recipient, title: n.title, body: n.body }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    status = r.status;
    retryAfterS = Number(r.headers.get("retry-after") ?? 0);
    const body = (await r.json().catch(() => ({}))) as { id?: string; error?: string; duplicate?: boolean };
    providerId = body.id ?? null;
    detail = body.error ?? (body.duplicate ? "nhà cung cấp đã nhận trước đó, không gửi lại" : "");
  } catch (e) {
    status = 599; // our side: timeout or connection refused, treated like a 5xx
    detail = (e as Error).name === "TimeoutError" ? `quá ${SEND_TIMEOUT_MS} ms không trả lời` : String((e as Error).message);
  }

  const verdict = classify(status);
  if (verdict === "sent") {
    await pool.query(
      "UPDATE notifications SET status = 'sent', provider_id = $2, sent_at = now(), error = NULL, updated_at = now() WHERE id = $1",
      [n.id, providerId]);
    await event(n.id, "sent", `${NAME} · lần ${n.attempts}${detail ? ` · ${detail}` : ""}`);
  } else if (verdict === "invalid_token") {
    await pool.query("UPDATE devices SET active = false WHERE token = $1", [n.recipient]);
    await pool.query("UPDATE notifications SET status = 'failed', error = $2, updated_at = now() WHERE id = $1",
      [n.id, "thiết bị không còn cài app, đã tắt token này"]);
    await event(n.id, "failed", `HTTP 410 · tắt token ${n.recipient}`);
  } else if (verdict === "failed") {
    await pool.query("UPDATE notifications SET status = 'failed', error = $2, updated_at = now() WHERE id = $1", [n.id, `HTTP ${status} ${detail}`]);
    await event(n.id, "failed", `HTTP ${status} ${detail}`);
  } else if (status === 429) {
    // Throttled: the provider is fine, we were just too fast. Wait as asked and
    // do not count it as a failed attempt.
    const wait = Math.max(retryAfterS * 1000, 500) + Math.round(Math.random() * 500);
    await pool.query("UPDATE notifications SET status = 'retrying', attempts = attempts - 1, error = $2, updated_at = now() WHERE id = $1",
      [n.id, "HTTP 429 bị giới hạn tốc độ"]);
    await later(channel, n.id, Date.now() + wait);
    await event(n.id, "retrying", `HTTP 429 · nhà cung cấp yêu cầu chậm lại · thử lại sau ${wait} ms, không tính là một lần lỗi`);
  } else if (n.attempts >= MAX_ATTEMPTS) {
    await pool.query("UPDATE notifications SET status = 'dead', error = $2, updated_at = now() WHERE id = $1", [n.id, `HTTP ${status} ${detail}`]);
    await redis.xadd(dlq(channel), "*", "id", String(n.id), "error", `HTTP ${status} ${detail}`);
    await event(n.id, "dead", `hết ${MAX_ATTEMPTS} lần thử · HTTP ${status} ${detail}`);
  } else {
    const wait = backoffMs(n.attempts);
    await pool.query("UPDATE notifications SET status = 'retrying', error = $2, updated_at = now() WHERE id = $1", [n.id, `HTTP ${status} ${detail}`]);
    await later(channel, n.id, Date.now() + wait);
    await event(n.id, "retrying", `HTTP ${status} ${detail} · thử lại sau ${wait} ms`);
  }
}

async function loop(channel: Channel, slot: number): Promise<void> {
  const consumer = `${NAME}-${slot}`;
  // A blocking read holds its connection, so each slot gets its own.
  const conn = redis.duplicate();
  while (!stopping) {
    try {
      // First pick up entries another worker took and never acked (it crashed).
      const claimed = (await conn.xautoclaim(stream(channel), GROUP, consumer, 30_000, "0-0", "COUNT", 10)) as [string, [string, string[]][]];
      let entries = claimed[1].filter((e) => e[1]);
      if (entries.length === 0) {
        const res = (await conn.xreadgroup("GROUP", GROUP, consumer, "COUNT", 5, "BLOCK", 1000, "STREAMS", stream(channel), ">")) as
          [string, [string, string[]][]][] | null;
        entries = res?.[0]?.[1] ?? [];
      }
      for (const [entryId, fields] of entries) {
        const id = fields[fields.indexOf("id") + 1];
        await handle(channel, id);
        await redis.xack(stream(channel), GROUP, entryId);
        await redis.xdel(stream(channel), entryId);
      }
    } catch (e) {
      console.error(`[${consumer}] ${channel}:`, (e as Error).message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  conn.disconnect();
}

async function scheduler(): Promise<void> {
  while (!stopping) {
    try { await promoteDue(); } catch (e) { console.error("scheduler:", (e as Error).message); }
    await new Promise((r) => setTimeout(r, 250));
  }
}

export async function startWorker(): Promise<void> {
  await pool.query(SCHEMA);
  const channels = (process.env.CHANNELS ?? CHANNELS.join(",")).split(",").map((s) => s.trim()) as Channel[];
  await ensureGroups(channels);
  console.log(`[${NAME}] sending ${channels.join(", ")} with ${CONCURRENCY} slots each`);
  const loops = channels.flatMap((c) => Array.from({ length: CONCURRENCY }, (_, i) => loop(c, i)));
  const stop = () => { stopping = true; console.log(`[${NAME}] stopping after the current messages`); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  await Promise.all([...loops, scheduler()]);
  await pool.end();
  redis.disconnect();
}
