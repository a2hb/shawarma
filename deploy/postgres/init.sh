#!/bin/bash
# First start of an empty Postgres volume only (docker-entrypoint-initdb.d). The server connects as
# `shawarma`, which owns its database but is not a superuser; the extensions it needs are created
# here, as the superuser, so its migrations find them in place.
set -euo pipefail
: "${SHAWARMA_DB_PASSWORD:?SHAWARMA_DB_PASSWORD is not set}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  --set=pw="$SHAWARMA_DB_PASSWORD" <<'SQL'
create role shawarma login password :'pw';
create database shawarma owner shawarma;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname shawarma <<'SQL'
create extension if not exists vector;
create extension if not exists pg_trgm;
create extension if not exists citext;
SQL
