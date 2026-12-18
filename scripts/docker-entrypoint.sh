#!/bin/sh
# Container entrypoint: wait for MongoDB + create indexes, then run the requested command.
#   docker compose up                 → start (next start)
#   docker compose run --rm web seed  → seed the owner account + sample leads
#   docker compose run --rm web setup → create indexes only
#   docker compose run --rm web sh    → any other command runs directly
set -eu

cd /app

echo "leadflow: waiting for MongoDB and applying indexes…"
attempt=1
max_attempts=30
until node scripts/with-env.mjs --import tsx packages/db/scripts/setup.ts; do
  if [ "$attempt" -ge "$max_attempts" ]; then
    echo "leadflow: could not reach MongoDB after $attempt attempts" >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep 2
done

case "${1:-start}" in
  start)
    cd /app/apps/web
    exec node ../../node_modules/next/dist/bin/next start -H 0.0.0.0 -p "${PORT:-3000}"
    ;;
  seed)
    exec npm run db:seed
    ;;
  setup)
    echo "leadflow: indexes are in place"
    ;;
  *)
    exec "$@"
    ;;
esac
