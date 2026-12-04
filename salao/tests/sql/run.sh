#!/usr/bin/env bash
# Uso: PGHOST=... PGPORT=... PGUSER=postgres tests/sql/run.sh   (precisa de um Postgres 14+ descartável)
set -euo pipefail
cd "$(dirname "$0")/../.."
db=salon_test_$$
createdb "$db"; trap 'dropdb "$db"' EXIT
psql -q -d "$db" -v ON_ERROR_STOP=1 -f tests/sql/stubs.sql
psql -q -d "$db" -v ON_ERROR_STOP=1 -f supabase/migrations/20261204120000_salon_schema.sql 2>&1 | grep -v NOTICE || true
psql -q -d "$db" -v ON_ERROR_STOP=1 -f tests/sql/booking.test.sql 2>&1 | grep -v NOTICE
