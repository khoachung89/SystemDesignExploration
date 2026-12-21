#!/bin/sh
# Entrypoint of the read replica.
#
# On first start (empty data directory) it clones the primary with
# pg_basebackup. "-R" writes standby.signal and primary_conninfo, so the
# server starts as a hot standby that streams changes from the primary and
# accepts read-only queries.
set -eu

: "${PRIMARY_HOST:?PRIMARY_HOST is required}"
: "${REPLICATION_USER:?REPLICATION_USER is required}"
: "${REPLICATION_PASSWORD:?REPLICATION_PASSWORD is required}"
PRIMARY_PORT="${PRIMARY_PORT:-5432}"
export PGDATA="${PGDATA:-/var/lib/postgresql/data}"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "replica: waiting for primary ${PRIMARY_HOST}:${PRIMARY_PORT}..."
  until pg_isready -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -q; do sleep 1; done

  echo "replica: cloning primary with pg_basebackup"
  mkdir -p "$PGDATA"
  chown -R postgres:postgres "$PGDATA"
  chmod 700 "$PGDATA"
  su-exec postgres env PGPASSWORD="$REPLICATION_PASSWORD" \
    pg_basebackup -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -U "$REPLICATION_USER" \
      -D "$PGDATA" -R -X stream -P
  echo "replica: base backup done"
fi

# Hand over to the official entrypoint. The data directory is not empty, so it
# skips initdb and just starts the server (in standby mode).
exec docker-entrypoint.sh postgres -c hot_standby=on
