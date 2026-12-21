-- Saved estimation scenarios (chapter 2). The benchmark creates its own tables.
CREATE TABLE IF NOT EXISTS scenarios (
    id         BIGSERIAL PRIMARY KEY,
    name       TEXT        NOT NULL,
    data       JSONB       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
