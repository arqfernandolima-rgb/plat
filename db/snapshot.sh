#!/usr/bin/env bash
# Export the web app's read models to web/src/data/ so the app works without a database:
# library.json (v_library), communities.json (v_communities), activity.json (v_activity).
# Usage: db/snapshot.sh [psql connection args]   e.g. db/snapshot.sh -d plat   or   db/snapshot.sh "$DATABASE_URL"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
data="$here/../web/src/data"
mkdir -p "$data"
q() { psql "$@" -At -v ON_ERROR_STOP=1; }
q "$@" -c "select coalesce(jsonb_agg(doc order by plan_name), '[]'::jsonb)::text from v_library where status <> 'retired'" > "$data/library.json"
q "$@" -c "select coalesce(jsonb_agg(doc order by source = 'plat' desc, name), '[]'::jsonb)::text from v_communities" > "$data/communities.json"
q "$@" -c "select coalesce(jsonb_agg(to_jsonb(a) - 'id' order by at desc), '[]'::jsonb)::text from (select * from v_activity order by at desc limit 200) a" > "$data/activity.json"
echo "wrote $data: $(grep -o "\"plan_code\"" "$data/library.json" | wc -l) plan codes, $(grep -o "\"slug\"" "$data/communities.json" | wc -l) slugs"
