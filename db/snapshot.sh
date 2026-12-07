#!/usr/bin/env bash
# Export the library read model (v_library) to web/src/data/library.json so the web app works without a database.
# Usage: db/snapshot.sh [psql connection args]   e.g. db/snapshot.sh -d plat   or   db/snapshot.sh "$DATABASE_URL"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../web/src/data/library.json"
mkdir -p "$(dirname "$out")"
psql "$@" -At -v ON_ERROR_STOP=1 \
  -c "select jsonb_pretty(coalesce(jsonb_agg(doc order by plan_name), '[]'::jsonb)) from v_library where status <> 'retired'" > "$out"
echo "wrote $out ($(grep -c '"plan_code"' "$out") templates)"
