import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { pool, SCHEMA, seed, event } from "./db.js";
import { redis, enqueue, later, ensureGroups, underCap, stream, dlq, GROUP, DELAYED, CAPS, SEND_RATE } from "./queue.js";
import { EVENTS, CHANNELS, CATEGORIES, renderFor, type Channel } from "./templates.js";

const PROVIDERS_URL = process.env.PROVIDERS_URL ?? "http://localhost:8090";

interface NotifyBody {
  event: string;
  user_ids: number[];
  data?: Record<string, string>;
  channels?: Channel[];
  idempotency_key?: string;
  send_in_s?: number;
}

type Outcome = "queued" | "scheduled" | "skipped_optout" | "skipped_no_contact" | "rate_limited" | "duplicate";

export async function startApi(): Promise<void> {
  const app = Fastify({ logger: { level: "warn" } });
  await pool.query(SCHEMA);
  await seed();
  await ensureGroups(CHANNELS);

  app.get("/healthz", async () => "ok");

  app.get("/api/meta", async () => ({
    events: Object.fromEntries(Object.entries(EVENTS).map(([k, v]) => [k, { category: v.category, channels: v.channels, vars: v.vars }])),
    channels: CHANNELS, categories: CATEGORIES, caps_per_hour: CAPS,
  }));

  app.get("/api/users", async () => {
    const users = (await pool.query("SELECT * FROM users ORDER BY id")).rows;
    const devices = (await pool.query("SELECT * FROM devices ORDER BY id")).rows;
    const prefs = (await pool.query("SELECT * FROM preferences")).rows;
    return users.map((u) => ({
      ...u,
      devices: devices.filter((d) => d.user_id === u.id),
      prefs: Object.fromEntries(prefs.filter((p) => p.user_id === u.id).map((p) => [`${p.channel}:${p.category}`, p.enabled])),
    }));
  });

  app.put<{ Params: { id: string }; Body: { channel: Channel; category: string; enabled: boolean } }>(
    "/api/users/:id/prefs", async (req, reply) => {
      const { channel, category, enabled } = req.body ?? ({} as never);
      if (!CHANNELS.includes(channel) || !CATEGORIES.includes(category as never)) return reply.code(400).send({ error: "kênh hoặc loại không hợp lệ" });
      if (category === "security" && !enabled) return reply.code(400).send({ error: "không thể tắt thông báo bảo mật" });
      await pool.query(`INSERT INTO preferences (user_id, channel, category, enabled) VALUES ($1,$2,$3,$4)
        ON CONFLICT (user_id, channel, category) DO UPDATE SET enabled = EXCLUDED.enabled`, [req.params.id, channel, category, enabled]);
      return { ok: true };
    });

  app.post<{ Body: NotifyBody }>("/api/notify", async (req, reply) => {
    const b = req.body;
    const def = b && EVENTS[b.event];
    if (!def) return reply.code(400).send({ error: "event không tồn tại" });
    if (!Array.isArray(b.user_ids) || b.user_ids.length === 0) return reply.code(400).send({ error: "cần ít nhất một user_id" });
    const channels = (b.channels?.length ? b.channels : def.channels).filter((c) => def.channels.includes(c));
    if (channels.length === 0) return reply.code(400).send({ error: "sự kiện này không gửi qua các kênh đó" });
    const missing = def.vars.filter((v) => !b.data?.[v]);
    if (missing.length) return reply.code(400).send({ error: `thiếu dữ liệu: ${missing.join(", ")}` });
    const delayS = Math.max(0, Math.min(Number(b.send_in_s ?? 0), 86_400));

    const requestId = randomUUID();
    const users = (await pool.query("SELECT * FROM users WHERE id = ANY($1)", [b.user_ids])).rows;
    const results: { user_id: number; channel: Channel; recipient: string | null; outcome: Outcome; id?: string }[] = [];

    for (const u of users) {
      const prefs = (await pool.query("SELECT channel, enabled FROM preferences WHERE user_id = $1 AND category = $2", [u.id, def.category])).rows;
      for (const ch of channels) {
        const enabled = prefs.find((p) => p.channel === ch)?.enabled ?? true;
        const recipients: string[] =
          ch === "push" ? (await pool.query("SELECT token FROM devices WHERE user_id = $1 AND active ORDER BY id", [u.id])).rows.map((d) => d.token)
          : ch === "sms" ? (u.phone ? [u.phone] : [])
          : (u.email ? [u.email] : []);

        let outcome: Outcome | null = null;
        if (def.category !== "security" && !enabled) outcome = "skipped_optout";
        else if (recipients.length === 0) outcome = "skipped_no_contact";
        else if (!(await underCap(u.id, ch, def.category))) outcome = "rate_limited";

        const text = renderFor(b.event, ch, u.locale, { ...(b.data ?? {}), name: u.name });
        for (const to of outcome ? [recipients[0] ?? null] : recipients) {
          const status = outcome ?? (delayS > 0 ? "scheduled" : "queued");
          const ins = await pool.query(
            `INSERT INTO notifications (request_id, idempotency_key, user_id, channel, category, event, recipient, title, body, status, send_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(secs => $11))
             ON CONFLICT (idempotency_key, user_id, channel, recipient) WHERE idempotency_key IS NOT NULL DO NOTHING
             RETURNING id`,
            [requestId, b.idempotency_key || null, u.id, ch, def.category, b.event, to, text.title, text.body, status, delayS]);
          if (ins.rowCount === 0) {
            results.push({ user_id: u.id, channel: ch, recipient: to, outcome: "duplicate" });
            continue;
          }
          const id = ins.rows[0].id as string;
          await event(id, status, status === "scheduled" ? `gửi sau ${delayS} s` : undefined);
          if (status === "queued") await enqueue(ch, id);
          if (status === "scheduled") await later(ch, id, Date.now() + delayS * 1000);
          results.push({ user_id: u.id, channel: ch, recipient: to, outcome: status as Outcome, id });
        }
      }
    }
    return reply.code(202).send({ request_id: requestId, results });
  });

  app.get<{ Querystring: { status?: string; limit?: string } }>("/api/notifications", async (req) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 50), 1), 500);
    const args: unknown[] = [limit];
    let where = "";
    if (req.query.status) { where = "WHERE n.status = $2"; args.push(req.query.status); }
    return (await pool.query(
      `SELECT n.*, u.name AS user_name FROM notifications n JOIN users u ON u.id = n.user_id ${where} ORDER BY n.id DESC LIMIT $1`, args)).rows;
  });

  app.get<{ Params: { id: string } }>("/api/notifications/:id", async (req, reply) => {
    const n = (await pool.query("SELECT * FROM notifications WHERE id = $1", [req.params.id])).rows[0];
    if (!n) return reply.code(404).send({ error: "không có" });
    const events = (await pool.query("SELECT at, status, detail FROM notification_events WHERE notification_id = $1 ORDER BY id", [req.params.id])).rows;
    return { ...n, events };
  });

  app.get("/api/stats", async () => {
    const byStatus = (await pool.query("SELECT channel, status, count(*)::int AS n FROM notifications GROUP BY 1,2")).rows;
    const queues: Record<string, unknown> = {};
    for (const c of CHANNELS) {
      const len = await redis.xlen(stream(c));
      let pending = 0;
      try { pending = Number(((await redis.xpending(stream(c), GROUP)) as unknown[])[0] ?? 0); } catch { /* no group yet */ }
      let lag = 0;
      try {
        const groups = (await redis.xinfo("GROUPS", stream(c))) as unknown[][];
        const g = groups.find((x) => x[1] === GROUP);
        if (g) lag = Number(g[g.indexOf("lag") + 1] ?? 0);
      } catch { /* none */ }
      queues[c] = { waiting: lag, in_flight: pending, dead: await redis.xlen(dlq(c)), stream_len: len };
    }
    const delayed = await redis.zcard(DELAYED);
    const latency = (await pool.query(`SELECT channel,
        round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM sent_at - coalesce(send_at, created_at)) * 1000)) AS p50_ms,
        round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM sent_at - coalesce(send_at, created_at)) * 1000)) AS p95_ms
      FROM notifications WHERE sent_at IS NOT NULL GROUP BY channel`)).rows;
    return { by_status: byStatus, queues, delayed, latency };
  });

  app.post<{ Params: { channel: Channel } }>("/api/dlq/:channel/replay", async (req, reply) => {
    const c = req.params.channel;
    if (!CHANNELS.includes(c)) return reply.code(400).send({ error: "kênh không hợp lệ" });
    const items = await redis.xrange(dlq(c), "-", "+", "COUNT", 500);
    let n = 0;
    for (const [entryId, fields] of items) {
      const id = fields[fields.indexOf("id") + 1];
      await pool.query("UPDATE notifications SET status = 'queued', attempts = 0, error = NULL, updated_at = now() WHERE id = $1", [id]);
      await event(id, "queued", "gửi lại từ hàng đợi lỗi");
      await enqueue(c, id);
      await redis.xdel(dlq(c), entryId);
      n++;
    }
    return { replayed: n };
  });

  // Delivery reports from providers: they arrive later, separately from the send call.
  app.post<{ Body: { provider_id: string; status: "delivered" } }>("/api/callbacks", async (req, reply) => {
    const { provider_id, status } = req.body ?? ({} as never);
    if (status !== "delivered") return reply.code(400).send({ error: "status không hỗ trợ" });
    const r = await pool.query(
      `UPDATE notifications SET status = 'delivered', delivered_at = now(), updated_at = now()
       WHERE provider_id = $1 AND status = 'sent' RETURNING id`, [provider_id]);
    for (const row of r.rows) await event(row.id, "delivered", "báo cáo từ nhà cung cấp");
    return { updated: r.rowCount };
  });

  // Open tracking: in a real email this is a 1×1 image or a redirect link.
  app.post<{ Params: { id: string } }>("/api/track/open/:id", async (req) => {
    const r = await pool.query(
      "UPDATE notifications SET opened_at = coalesce(opened_at, now()), status = 'opened', updated_at = now() WHERE id = $1 AND status IN ('sent','delivered') RETURNING id",
      [req.params.id]);
    if (r.rowCount) await event(req.params.id, "opened");
    return { updated: r.rowCount };
  });

  app.get("/api/send-rate", async () => {
    const h = await redis.hgetall(SEND_RATE);
    return Object.fromEntries(CHANNELS.map((c) => [c, Number(h[c] ?? 0)]));
  });
  app.post<{ Body: Partial<Record<Channel, number>> }>("/api/send-rate", async (req) => {
    for (const c of CHANNELS) {
      const v = req.body?.[c];
      if (typeof v === "number" && v >= 0) await redis.hset(SEND_RATE, c, Math.floor(v));
    }
    const h = await redis.hgetall(SEND_RATE);
    return Object.fromEntries(CHANNELS.map((c) => [c, Number(h[c] ?? 0)]));
  });

  // Provider settings and inboxes live in the provider simulator; the UI reaches them through here.
  app.get("/api/providers", async () => (await fetch(`${PROVIDERS_URL}/__config`)).json());
  app.post<{ Body: unknown }>("/api/providers", async (req) =>
    (await fetch(`${PROVIDERS_URL}/__config`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req.body) })).json());
  app.get<{ Params: { id: string } }>("/api/inbox/:id", async (req, reply) => {
    const u = (await pool.query("SELECT * FROM users WHERE id = $1", [req.params.id])).rows[0];
    if (!u) return reply.code(404).send({ error: "không có" });
    const tokens = (await pool.query("SELECT token FROM devices WHERE user_id = $1", [u.id])).rows.map((d) => d.token);
    const to = [...tokens, u.phone, u.email].filter(Boolean).join(",");
    return (await fetch(`${PROVIDERS_URL}/__inbox?to=${encodeURIComponent(to)}`)).json();
  });

  app.post("/api/reset", async () => {
    await pool.query("TRUNCATE notifications, notification_events");
    await pool.query("UPDATE devices SET active = true");
    const keys = [...(await redis.keys("cap:*")), DELAYED, SEND_RATE, ...CHANNELS.map(dlq)];
    if (keys.length) await redis.del(...keys);
    // Empty the streams but keep them and their group, so workers blocked on them keep waiting.
    for (const c of CHANNELS) {
      await redis.xtrim(stream(c), "MAXLEN", 0);
      await redis.xgroup("SETID", stream(c), GROUP, "$");
    }
    await fetch(`${PROVIDERS_URL}/__reset`, { method: "POST" }).catch(() => undefined);
    return { ok: true };
  });

  const port = Number(process.env.PORT ?? 8080);
  await app.listen({ port, host: "0.0.0.0" });
  console.log(`api on :${port}`);
}
