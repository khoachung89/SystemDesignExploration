import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://notify:notify@localhost:5432/notify",
  max: 10,
});

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  email      text,
  phone      text,
  locale     text NOT NULL DEFAULT 'vi',
  timezone   text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'
);
CREATE TABLE IF NOT EXISTS devices (
  id        serial PRIMARY KEY,
  user_id   int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform  text NOT NULL,              -- ios | android
  token     text NOT NULL UNIQUE,
  active    boolean NOT NULL DEFAULT true
);
-- A missing row means "enabled": users only store what they turned off or on.
CREATE TABLE IF NOT EXISTS preferences (
  user_id   int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel   text NOT NULL,
  category  text NOT NULL,
  enabled   boolean NOT NULL,
  PRIMARY KEY (user_id, channel, category)
);
CREATE TABLE IF NOT EXISTS notifications (
  id               bigserial PRIMARY KEY,
  request_id       text NOT NULL,
  idempotency_key  text,
  user_id          int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel          text NOT NULL,
  category         text NOT NULL,
  event            text NOT NULL,
  recipient        text,             -- device token, phone or email at queue time
  title            text NOT NULL DEFAULT '',
  body             text NOT NULL DEFAULT '',
  status           text NOT NULL,
  attempts         int NOT NULL DEFAULT 0,
  provider_id      text,
  error            text,
  send_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  delivered_at     timestamptz,
  opened_at        timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
-- The same request sent twice creates nothing new: one row per key, user, channel and recipient.
CREATE UNIQUE INDEX IF NOT EXISTS notifications_idem
  ON notifications (idempotency_key, user_id, channel, recipient) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_recent ON notifications (id DESC);
CREATE INDEX IF NOT EXISTS notifications_status ON notifications (status);
CREATE TABLE IF NOT EXISTS notification_events (
  id               bigserial PRIMARY KEY,
  notification_id  bigint NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  status           text NOT NULL,
  detail           text
);
CREATE INDEX IF NOT EXISTS notification_events_n ON notification_events (notification_id, id);
`;

/** Sample users, each showing one situation. */
export async function seed(): Promise<void> {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM users");
  if (rows[0].n > 0) return;
  const users: [string, string | null, string | null, string][] = [
    ["An", "an@example.test", "+84900000001", "vi"],         // has everything
    ["Bình", "binh@example.test", null, "vi"],               // no phone: SMS is skipped
    ["Chi", "chi@example.test", "+84900000003", "vi"],       // one phone no longer has the app
    ["Dũng", "dung@example.test", "+84900000004", "vi"],     // turned marketing off
    ["Emily", "emily@example.test", "+14150000005", "en"],   // English templates
  ];
  for (const [name, email, phone, locale] of users) {
    await pool.query("INSERT INTO users (name, email, phone, locale) VALUES ($1,$2,$3,$4)", [name, email, phone, locale]);
  }
  await pool.query(`INSERT INTO devices (user_id, platform, token) VALUES
    (1,'ios','tok-an-iphone'), (1,'android','tok-an-tablet'),
    (2,'android','tok-binh-phone'),
    (3,'ios','tok-chi-new'), (3,'android','dead-chi-old'),
    (4,'ios','tok-dung-phone'),
    (5,'ios','tok-emily-phone')`);
  await pool.query(`INSERT INTO preferences (user_id, channel, category, enabled) VALUES
    (4,'push','marketing',false), (4,'sms','marketing',false), (4,'email','marketing',false)`);
}

export async function event(id: number | string, status: string, detail?: string): Promise<void> {
  await pool.query("INSERT INTO notification_events (notification_id, status, detail) VALUES ($1,$2,$3)", [id, status, detail ?? null]);
}
