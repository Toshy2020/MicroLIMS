#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
case "${1:-}" in
  ""|--data-only) ;;
  *) printf 'Usage: %s [--data-only]\n' "$0" >&2; exit 2 ;;
esac
if (( $# > 1 )); then exit 2; fi

root="$PWD"
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGDATABASE
export SHOTS_API_URL=http://127.0.0.1:5187 SHOTS_APP_URL=http://127.0.0.1:5188
export SHOTS_OUT_DIR="$root/documents/Screenshots"
export Seed__InitialAdminPassword="Aa1!$(openssl rand -hex 24)"
export Jwt__Key="$(openssl rand -base64 48)"
export ConnectionStrings__Default="Host=127.0.0.1;Port=5432;Username=postgres;Database=microlims_shots_$(date +%s)_$$"
db="${ConnectionStrings__Default##*=}"
export ASPNETCORE_ENVIRONMENT=Development ASPNETCORE_URLS="$SHOTS_API_URL"
export Frontend__Origin="$SHOTS_APP_URL" VITE_API_BASE_URL="$SHOTS_API_URL" VITE_APP_LOCALE=en

api_pid= app_pid= db_created=
cleanup() {
  local result=$?
  trap - EXIT
  for pid in "$app_pid" "$api_pid"; do
    if [[ -n "$pid" ]]; then
      kill -TERM -- "-$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [[ -n "$db_created" ]]; then dropdb --force -- "$db" || result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p tools/screenshots/out
for port in 5187 5188; do
  if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    printf 'Port %s is already in use\n' "$port" >&2
    exit 1
  fi
done

createdb -- "$db"
db_created=1
setsid dotnet run --no-launch-profile --project backend/MicroLIMS.API >tools/screenshots/out/api.log 2>&1 &
api_pid=$!

wait_for() {
  local url=$1 pid=$2
  for ((attempt=0; attempt<180; attempt++)); do
    if curl --fail --silent --max-time 2 "$url" >/dev/null; then return; fi
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 2
  done
  printf 'Service unavailable at %s (see tools/screenshots/out)\n' "$url" >&2
  return 1
}

wait_for "$SHOTS_API_URL/health/ready" "$api_pid"
if [[ "${1:-}" == --data-only ]]; then
  npm --prefix tools/screenshots run capture -- --data-only
else
  setsid npm --prefix frontend run dev -- --host 127.0.0.1 --port 5188 --strictPort >tools/screenshots/out/frontend.log 2>&1 &
  app_pid=$!
  wait_for "$SHOTS_APP_URL" "$app_pid"
  npm --prefix tools/screenshots run capture
fi
