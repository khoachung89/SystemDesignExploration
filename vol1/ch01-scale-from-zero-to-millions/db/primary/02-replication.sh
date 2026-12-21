#!/bin/sh
# Runs once on the primary (official postgres image, /docker-entrypoint-initdb.d).
# Creates the role the replica uses to stream WAL, and allows it in pg_hba.conf.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE ${REPLICATION_USER} WITH REPLICATION LOGIN PASSWORD '${REPLICATION_PASSWORD}';
SQL

# Allow replication connections from any address on the private network.
echo "host replication ${REPLICATION_USER} all scram-sha-256" >> "$PGDATA/pg_hba.conf"
