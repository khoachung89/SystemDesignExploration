-- Schema for the chapter 1 sample. Runs once, on the primary, when its data
-- directory is empty. The replica receives it through replication.
CREATE TABLE IF NOT EXISTS posts (
    id           BIGSERIAL PRIMARY KEY,
    author       TEXT        NOT NULL,
    content      TEXT        NOT NULL,
    status       TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed')),
    word_count   INT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ
);

INSERT INTO posts (author, content, status, word_count, processed_at) VALUES
  ('system', 'Xin chào! Đây là bài viết mẫu đầu tiên.', 'processed', 8, now());
