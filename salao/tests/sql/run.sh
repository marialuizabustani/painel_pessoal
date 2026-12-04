#!/usr/bin/env bash
# Uso: PGHOST=... PGPORT=... PGUSER=postgres tests/sql/run.sh   (precisa de um Postgres 14+ descartável)
set -euo pipefail
cd "$(dirname "$0")/../.."
for t in booking accounts; do
  db=salon_test_$$; createdb "$db"
  psql -q -d "$db" -v ON_ERROR_STOP=1 -f tests/sql/stubs.sql
  for f in supabase/migrations/*.sql; do psql -q -d "$db" -v ON_ERROR_STOP=1 -f "$f" 2>&1 | grep -v NOTICE || true; done
  psql -q -d "$db" -v ON_ERROR_STOP=1 -f "tests/sql/$t.test.sql" 2>&1 | grep -v NOTICE | grep -E "OK|ERROR|FALHOU" || true
  dropdb "$db"
done
