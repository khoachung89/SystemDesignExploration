-- Cluster metadata. In a real system this lives in a small consensus group
-- (Raft) inside the brokers or next to them; here one PostgreSQL plays that role.
CREATE TABLE IF NOT EXISTS brokers (
  id          int PRIMARY KEY,
  url         text NOT NULL,
  last_seen   timestamptz NOT NULL DEFAULT now(),
  alive       boolean NOT NULL DEFAULT true,
  stats       jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS topics (
  name        text PRIMARY KEY,
  partitions  int NOT NULL CHECK (partitions BETWEEN 1 AND 64),
  replication int NOT NULL CHECK (replication BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Who holds each partition, who leads it and which copies are in sync.
-- epoch goes up on every leader change; brokers ignore orders from older epochs.
CREATE TABLE IF NOT EXISTS partitions (
  topic     text REFERENCES topics(name) ON DELETE CASCADE,
  partition int,
  replicas  int[] NOT NULL,
  leader    int NOT NULL,          -- -1 = offline, no in-sync copy alive
  isr       int[] NOT NULL,
  epoch     int NOT NULL DEFAULT 1,
  PRIMARY KEY (topic, partition)
);

-- What each broker last reported for each copy: LEO, HW, size on disk.
CREATE TABLE IF NOT EXISTS replica_state (
  broker    int,
  topic     text,
  partition int,
  role      text,
  leo       bigint,
  hw        bigint,
  start_off bigint,
  bytes     bigint,
  segments  int,
  PRIMARY KEY (broker, topic, partition)
);

-- Consumer groups: members, their generation and the committed offsets.
CREATE TABLE IF NOT EXISTS group_members (
  grp        text,
  topic      text,
  member     text,
  last_seen  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (grp, member)
);

CREATE TABLE IF NOT EXISTS groups (
  grp        text PRIMARY KEY,
  topic      text NOT NULL,
  generation int NOT NULL DEFAULT 0,
  members    text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS offsets (
  grp        text,
  topic      text,
  partition  int,
  committed  bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (grp, topic, partition)
);

CREATE TABLE IF NOT EXISTS events (
  id    bigserial PRIMARY KEY,
  at    timestamptz NOT NULL DEFAULT now(),
  text  text NOT NULL
);
