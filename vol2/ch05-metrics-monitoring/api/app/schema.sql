CREATE TABLE IF NOT EXISTS targets (
  url        text PRIMARY KEY,
  job        text NOT NULL,
  instance   text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rules (
  id         serial PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  expr       text NOT NULL,
  op         text NOT NULL CHECK (op IN ('>', '<')),
  threshold  double precision NOT NULL,
  for_s      int NOT NULL DEFAULT 0,
  severity   text NOT NULL CHECK (severity IN ('page', 'ticket', 'info')),
  summary    text NOT NULL DEFAULT '',
  enabled    boolean NOT NULL DEFAULT true,
  last_eval  timestamptz,
  last_error text,
  eval_ms    double precision
);

-- One row per (rule, label set) that is currently pending or firing.
CREATE TABLE IF NOT EXISTS alert_state (
  rule_id      int NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  fingerprint  text NOT NULL,
  labels       jsonb NOT NULL,
  state        text NOT NULL CHECK (state IN ('pending', 'firing')),
  value        double precision,
  active_since timestamptz NOT NULL,
  firing_since timestamptz,
  last_notified timestamptz,
  PRIMARY KEY (rule_id, fingerprint)
);

CREATE TABLE IF NOT EXISTS silences (
  id        serial PRIMARY KEY,
  matchers  jsonb NOT NULL,          -- {"job": "checkout"}: every label must match
  comment   text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at   timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id       bigserial PRIMARY KEY,
  at       timestamptz NOT NULL DEFAULT now(),
  channel  text NOT NULL,
  rule     text NOT NULL,
  status   text NOT NULL,            -- firing | resolved | repeat | meta
  count    int NOT NULL,
  text     text NOT NULL,
  alerts   jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_at ON notifications (at DESC);

CREATE TABLE IF NOT EXISTS suppressed (
  id    bigserial PRIMARY KEY,
  at    timestamptz NOT NULL DEFAULT now(),
  rule  text NOT NULL,
  why   text NOT NULL,
  count int NOT NULL
);
