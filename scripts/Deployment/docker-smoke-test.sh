#!/usr/bin/env bash
# Start a built API image the way Render runs it and prove it becomes ready.
#
# Usage: scripts/Deployment/docker-smoke-test.sh <image>
#
# The container runs in Production mode against a throwaway PostgreSQL 18
# container, applies every committed migration to an empty database, and must
# answer GET /health/ready with HTTP 200 (database reachable, schema current)
# within SMOKE_TIMEOUT_SECONDS. If the process exits or never becomes ready,
# the container log is printed and the script fails.
#
# Every secret is generated for this run only and discarded with the
# containers. The variables set below are the ones Production refuses to
# start without; when a new one is added, add it here and to DEPLOYMENT.md
# (Step 2) in the same change.
set -euo pipefail

IMAGE="${1:?usage: $0 <image>}"
TIMEOUT="${SMOKE_TIMEOUT_SECONDS:-300}"
PORT="${SMOKE_PORT:-18080}"
RUN_ID="microlims-smoke-$$"
NETWORK="$RUN_ID"
DB="$RUN_ID-db"
API="$RUN_ID-api"

cleanup() {
  docker rm -f "$API" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT

show_api_log() {
  echo "----- API container log (last 200 lines) -----"
  docker logs --tail 200 "$API" 2>&1 || true
  echo "----------------------------------------------"
}

docker network create "$NETWORK" >/dev/null

docker run -d --name "$DB" --network "$NETWORK" \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:18 >/dev/null

echo "Waiting for PostgreSQL..."
for _ in $(seq 1 60); do
  if docker exec "$DB" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$DB" pg_isready -U postgres >/dev/null

docker run -d --name "$API" --network "$NETWORK" \
  -p "127.0.0.1:$PORT:8080" \
  -e ASPNETCORE_ENVIRONMENT=Production \
  -e APPLY_MIGRATIONS=true \
  -e "ConnectionStrings__Default=Host=$DB;Port=5432;Database=postgres;Username=postgres" \
  -e "Jwt__Key=$(openssl rand -base64 48)" \
  -e Mfa__ActiveKeyId=smoke \
  -e "Mfa__EncryptionKeys__smoke=$(openssl rand -base64 32)" \
  -e Frontend__Origin=https://smoke-test.invalid \
  -e Storage__Provider=Local \
  "$IMAGE" >/dev/null

echo "Waiting up to ${TIMEOUT}s for /health/ready..."
deadline=$(( $(date +%s) + TIMEOUT ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$API")" != "true" ]; then
    echo "::error::The API container exited during startup (exit code $(docker inspect -f '{{.State.ExitCode}}' "$API"))."
    show_api_log
    exit 1
  fi
  code=$(curl -s -o /tmp/"$RUN_ID"-ready.json -w '%{http_code}' "http://127.0.0.1:$PORT/health/ready" || true)
  if [ "$code" = "200" ]; then
    echo "API is ready: $(cat /tmp/"$RUN_ID"-ready.json)"
    rm -f /tmp/"$RUN_ID"-ready.json
    exit 0
  fi
  sleep 3
done

echo "::error::The API did not report ready within ${TIMEOUT}s (last status: ${code:-none})."
cat /tmp/"$RUN_ID"-ready.json 2>/dev/null || true
show_api_log
exit 1
