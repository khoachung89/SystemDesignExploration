CREATE TABLE IF NOT EXISTS sellers (
  id   text PRIMARY KEY,
  name text NOT NULL
);

-- One checkout is one payment by one buyer. It may pay several sellers.
CREATE TABLE IF NOT EXISTS checkouts (
  id           uuid PRIMARY KEY,
  idem_key     text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  buyer        text NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  currency     text NOT NULL DEFAULT 'VND',
  status       text NOT NULL CHECK (status IN ('created','pending','succeeded','failed','refunded','partially_refunded')),
  failure      text,
  psp_session  text UNIQUE,
  pay_url      text,
  create_tries int NOT NULL DEFAULT 0,
  next_try_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  paid_at      timestamptz
);
CREATE INDEX IF NOT EXISTS checkouts_retry ON checkouts (next_try_at) WHERE status = 'created';
CREATE INDEX IF NOT EXISTS checkouts_pending ON checkouts (updated_at) WHERE status = 'pending';
-- Older versions saved 'created' rows without a retry time, so the worker never saw them.
UPDATE checkouts SET next_try_at = now() WHERE status = 'created' AND next_try_at IS NULL;

-- The seller's share of a checkout.
CREATE TABLE IF NOT EXISTS payment_orders (
  id          uuid PRIMARY KEY,
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  seller_id   text NOT NULL REFERENCES sellers(id),
  amount      bigint NOT NULL CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS payment_orders_checkout ON payment_orders (checkout_id);

CREATE TABLE IF NOT EXISTS refunds (
  id          uuid PRIMARY KEY,
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  idem_key    text NOT NULL UNIQUE,
  amount      bigint NOT NULL CHECK (amount > 0),
  status      text NOT NULL CHECK (status IN ('requested','succeeded','failed')),
  psp_refund  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Every webhook (and every status we learn by asking) is stored once.
-- The primary key is what stops a repeated webhook from acting twice.
CREATE TABLE IF NOT EXISTS inbox (
  event_id    text PRIMARY KEY,
  type        text NOT NULL,
  session_id  text NOT NULL,
  source      text NOT NULL CHECK (source IN ('webhook','poll')),
  payload     jsonb NOT NULL,
  effect      text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_session ON inbox (session_id);

-- Transactional outbox: written in the same transaction as the state change,
-- read by the worker. A crash between the two can't lose or invent an event.
CREATE TABLE IF NOT EXISTS outbox (
  id           bigserial PRIMARY KEY,
  topic        text NOT NULL,
  key          text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts     int NOT NULL DEFAULT 0,
  last_error   text,
  dead         boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS outbox_todo ON outbox (id) WHERE processed_at IS NULL AND NOT dead;

-- Double-entry ledger. Entries are only ever added, never changed.
CREATE TABLE IF NOT EXISTS accounts (
  id   text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('asset','liability','revenue','expense')),
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_txns (
  id         uuid PRIMARY KEY,
  ref        text NOT NULL UNIQUE,     -- e.g. pay:<checkout>; makes posting idempotent
  kind       text NOT NULL,
  memo       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id         bigserial PRIMARY KEY,
  txn_id     uuid NOT NULL REFERENCES ledger_txns(id),
  account_id text NOT NULL REFERENCES accounts(id),
  debit      bigint NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit     bigint NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit = 0) <> (credit = 0))
);
CREATE INDEX IF NOT EXISTS ledger_entries_txn ON ledger_entries (txn_id);
CREATE INDEX IF NOT EXISTS ledger_entries_account ON ledger_entries (account_id);

-- Checked at commit: each transaction's debits equal its credits.
CREATE OR REPLACE FUNCTION ledger_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint;
BEGIN
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO d, c
    FROM ledger_entries WHERE txn_id = NEW.txn_id;
  IF d <> c THEN
    RAISE EXCEPTION 'ledger txn % unbalanced: debit % credit %', NEW.txn_id, d, c;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ledger_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_balanced();

CREATE OR REPLACE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'sổ cái chỉ được ghi thêm, không sửa hay xóa'; END $$;
DROP TRIGGER IF EXISTS ledger_append_only ON ledger_entries;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();

-- What each seller is owed, kept in step with the ledger in the same transaction.
CREATE TABLE IF NOT EXISTS wallets (
  seller_id  text PRIMARY KEY REFERENCES sellers(id),
  balance    bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recon_runs (
  id         serial PRIMARY KEY,
  day        date NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  psp_lines  int NOT NULL,
  matched    int NOT NULL,
  issues     int NOT NULL,
  payout     bigint
);
CREATE TABLE IF NOT EXISTS recon_items (
  id         serial PRIMARY KEY,
  run_id     int NOT NULL REFERENCES recon_runs(id),
  kind       text NOT NULL CHECK (kind IN ('missing_in_ledger','missing_at_psp','amount_mismatch','fee_mismatch','unknown_at_psp')),
  session_id text,
  checkout_id uuid,
  ours       bigint,
  theirs     bigint,
  note       text NOT NULL
);

INSERT INTO accounts (id, kind, name) VALUES
  ('psp_clearing', 'asset',   'Tiền cổng thanh toán còn giữ của ta'),
  ('bank',         'asset',   'Tài khoản ngân hàng của sàn'),
  ('psp_fees',     'expense', 'Phí cổng thanh toán'),
  ('commission',   'revenue', 'Hoa hồng của sàn')
ON CONFLICT DO NOTHING;

INSERT INTO sellers (id, name) VALUES
  ('s-tra',  'Trà Đồi Mây'),
  ('s-gom',  'Gốm Bến Nước'),
  ('s-sach', 'Hiệu Sách Gió')
ON CONFLICT DO NOTHING;
INSERT INTO accounts (id, kind, name)
  SELECT 'seller:' || id, 'liability', 'Phải trả người bán ' || name FROM sellers
ON CONFLICT DO NOTHING;
INSERT INTO wallets (seller_id) SELECT id FROM sellers ON CONFLICT DO NOTHING;
