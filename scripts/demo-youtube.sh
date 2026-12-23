#!/usr/bin/env bash

set -Eeuo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
API_BASE=${API_BASE:-http://127.0.0.1:3000/api/v1}
WORKER_READY_URL=${WORKER_READY_URL:-http://127.0.0.1:3001/health/ready}
ACTOR_ID=${ACTOR_ID:-youtube-demo}
RUN_TIMEOUT_SECONDS=${RUN_TIMEOUT_SECONDS:-180}
SEARCH_QUERY=${SEARCH_QUERY:-Playwright tutorial}
EXPECTED_TEXT=${EXPECTED_TEXT:-Playwright}
DEMO_SUFFIX=$(date +%Y%m%d%H%M%S)-$$
DEV_LOG=${DEV_LOG:-/tmp/autrilo-youtube-demo-${DEMO_SUFFIX}.log}
DEV_PID=""

log() {
  printf '\n==> %s\n' "$1"
}

fail() {
  printf '\nERROR: %s\n' "$1" >&2
  if [[ -f "$DEV_LOG" ]]; then
    printf '\nLast application logs (%s):\n' "$DEV_LOG" >&2
    tail -n 80 "$DEV_LOG" >&2 || true
  fi
  exit 1
}

cleanup() {
  if [[ -n "$DEV_PID" ]] && kill -0 "$DEV_PID" 2>/dev/null; then
    kill "$DEV_PID" 2>/dev/null || true
    wait "$DEV_PID" 2>/dev/null || true
  fi
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Required command '$1' is not installed."
}

wait_for_url() {
  local name=$1
  local url=$2
  local attempts=${3:-60}
  local count=1

  while ((count <= attempts)); do
    if curl --silent --fail "$url" >/dev/null 2>&1; then
      printf '%s is ready.\n' "$name"
      return 0
    fi
    if [[ -n "$DEV_PID" ]] && ! kill -0 "$DEV_PID" 2>/dev/null; then
      fail "Application processes stopped while waiting for $name."
    fi
    sleep 2
    ((count += 1))
  done

  fail "$name did not become ready: $url"
}

configured_database_is_ready() {
  pnpm --filter @autrilo/persistence exec node \
    --env-file-if-exists=../../.env \
    --input-type=module \
    --eval 'import pg from "pg"; const client = new pg.Client({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000}); try { await client.connect(); await client.query("select 1"); process.exitCode = 0; } catch { process.exitCode = 1; } finally { await client.end().catch(() => {}); }' \
    >/dev/null 2>&1
}

api_request() {
  local method=$1
  local path=$2
  local payload=${3:-}
  local -a arguments=(
    --silent
    --show-error
    --fail-with-body
    --request "$method"
    --header "x-autrilo-actor-id: $ACTOR_ID"
  )

  if [[ -n "$payload" ]]; then
    arguments+=(
      --header "Content-Type: application/json"
      --data-binary "$payload"
    )
  fi

  curl "${arguments[@]}" "$API_BASE$path"
}

json_id() {
  local json=$1
  local expression=$2
  local value
  value=$(jq -er "$expression" <<<"$json") || fail "Response did not contain $expression: $json"
  printf '%s' "$value"
}

trap cleanup EXIT INT TERM

cd "$ROOT_DIR"

require_command docker
require_command node
require_command pnpm
require_command curl
require_command jq

docker info >/dev/null 2>&1 || fail "Docker is not running."

if [[ ! -f .env ]]; then
  log "Creating .env from .env.example"
  cp .env.example .env
fi

log "Installing Node dependencies"
pnpm install --frozen-lockfile

if configured_database_is_ready; then
  log "Reusing the PostgreSQL database configured in .env"
  docker compose -f infra/compose.yaml up -d redis minio otel-collector
else
  log "Starting PostgreSQL, Redis, MinIO and OpenTelemetry"
  pnpm infra:up

  log "Waiting for PostgreSQL"
  postgres_ready=false
  for attempt in {1..60}; do
    if docker compose -f infra/compose.yaml exec -T postgres \
      pg_isready -U autrilo -d autrilo >/dev/null 2>&1; then
      postgres_ready=true
      break
    fi
    printf 'PostgreSQL is not ready yet (attempt %s/60). Retrying...\n' "$attempt"
    sleep 2
  done
  [[ "$postgres_ready" == true ]] || fail "PostgreSQL did not become ready."
fi

log "Applying pending database migrations"
pnpm db:migrate

log "Ensuring Playwright Chromium is installed"
pnpm browser:install

log "Starting API, worker and web application"
pnpm dev >"$DEV_LOG" 2>&1 &
DEV_PID=$!

wait_for_url "API" "$API_BASE/health/ready"
wait_for_url "Worker" "$WORKER_READY_URL"

log "1/9 Creating organization"
organization_payload=$(jq -nc \
  --arg slug "youtube-demo-$DEMO_SUFFIX" \
  '{slug: $slug, name: "YouTube Demo"}')
organization=$(api_request POST "/organizations" "$organization_payload")
organization_id=$(json_id "$organization" '.id')
printf 'organizationId=%s\n' "$organization_id"

log "2/9 Creating project"
project_payload=$(jq -nc \
  --arg slug "youtube-tests-$DEMO_SUFFIX" \
  '{slug: $slug, name: "YouTube Tests"}')
project=$(api_request POST "/organizations/$organization_id/projects" "$project_payload")
project_id=$(json_id "$project" '.id')
printf 'projectId=%s\n' "$project_id"
project_path="/organizations/$organization_id/projects/$project_id"

log "3/9 Registering YouTube application"
application_payload=$(jq -nc '{
  slug: "youtube",
  name: "YouTube",
  allowedDomains: ["https://www.youtube.com"]
}')
application=$(api_request POST "$project_path/applications" "$application_payload")
application_id=$(json_id "$application" '.application.id')
printf 'applicationId=%s\n' "$application_id"
application_path="$project_path/applications/$application_id"

log "4/9 Creating production environment"
environment_payload=$(jq -nc '{
  name: "production",
  baseUrl: "https://www.youtube.com",
  variables: {locale: "en"}
}')
environment=$(api_request POST "$application_path/environments" "$environment_payload")
environment_id=$(json_id "$environment" '.id')
printf 'environmentId=%s\n' "$environment_id"

log "5/9 Creating and publishing workflow"
workflow_payload=$(jq -nc '{
  slug: "search-and-verify",
  name: "Search YouTube and verify results",
  definition: {
    schemaVersion: 1,
    steps: [
      {
        id: "open-youtube",
        type: "goto",
        url: "/",
        waitUntil: "domcontentloaded",
        timeoutMs: 30000
      },
      {
        id: "enter-search",
        type: "fill",
        locator: {by: "css", value: "input[name=\"search_query\"]"},
        value: "{{data.query}}",
        timeoutMs: 30000
      },
      {
        id: "click-search",
        type: "click",
        locator: {by: "css", value: "button#search-icon-legacy"},
        timeoutMs: 30000
      },
      {
        id: "wait-for-results",
        type: "waitFor",
        locator: {by: "css", value: "ytd-search ytd-video-renderer:first-of-type"},
        state: "visible",
        timeoutMs: 30000
      },
      {
        id: "verify-results",
        type: "assertText",
        locator: {by: "css", value: "ytd-search"},
        expected: "{{data.expected}}",
        match: "contains",
        timeoutMs: 30000
      },
      {
        id: "capture-first-title",
        type: "extractText",
        locator: {by: "css", value: "ytd-video-renderer:first-of-type #video-title"},
        saveAs: "firstVideoTitle",
        timeoutMs: 30000
      },
      {
        id: "take-screenshot",
        type: "screenshot",
        name: "youtube-search-results",
        fullPage: true
      }
    ]
  }
}')
workflow=$(api_request POST "$application_path/workflows" "$workflow_payload")
workflow_id=$(json_id "$workflow" '.id')
workflow_publication=$(api_request POST "$application_path/workflows/$workflow_id/publish" '{"expectedRevision":1}')
workflow_version=$(json_id "$workflow_publication" '.version.version')
printf 'workflowId=%s workflowVersion=%s\n' "$workflow_id" "$workflow_version"

log "6/9 Creating and publishing dataset"
dataset_payload=$(jq -nc \
  --arg query "$SEARCH_QUERY" \
  --arg expected "$EXPECTED_TEXT" \
  '{
  slug: "youtube-search-data",
  name: "YouTube Search Data",
  definition: {
    schemaVersion: 1,
    rows: [{query: $query, expected: $expected}]
  }
}')
dataset=$(api_request POST "$project_path/datasets" "$dataset_payload")
dataset_id=$(json_id "$dataset" '.id')
dataset_publication=$(api_request POST "$project_path/datasets/$dataset_id/publish" '{"expectedRevision":1}')
dataset_version=$(json_id "$dataset_publication" '.version.version')
printf 'datasetId=%s datasetVersion=%s\n' "$dataset_id" "$dataset_version"

log "7/9 Triggering browser run"
run_payload=$(jq -nc \
  --arg applicationId "$application_id" \
  --arg environmentId "$environment_id" \
  --arg workflowId "$workflow_id" \
  --argjson workflowVersion "$workflow_version" \
  --arg datasetId "$dataset_id" \
  --argjson datasetVersion "$dataset_version" \
  '{
    applicationId: $applicationId,
    environmentId: $environmentId,
    workflowId: $workflowId,
    workflowVersion: $workflowVersion,
    dataset: {datasetId: $datasetId, version: $datasetVersion}
  }')
run=$(curl \
  --silent \
  --show-error \
  --fail-with-body \
  --request POST \
  --header "Content-Type: application/json" \
  --header "x-autrilo-actor-id: $ACTOR_ID" \
  --header "Idempotency-Key: youtube-demo-$DEMO_SUFFIX" \
  --data-binary "$run_payload" \
  "$API_BASE$project_path/runs")
run_id=$(json_id "$run" '.run.id')
printf 'runId=%s\n' "$run_id"

log "8/9 Waiting for run completion"
deadline=$((SECONDS + RUN_TIMEOUT_SECONDS))
run_status=""
while ((SECONDS < deadline)); do
  run_state=$(api_request GET "$project_path/runs/$run_id")
  run_status=$(json_id "$run_state" '.status')
  printf 'status=%s\n' "$run_status"
  case "$run_status" in
    succeeded | failed | cancelled)
      break
      ;;
  esac
  sleep 2
done

[[ "$run_status" == "succeeded" || "$run_status" == "failed" || "$run_status" == "cancelled" ]] || \
  fail "Run did not finish within $RUN_TIMEOUT_SECONDS seconds."

log "9/9 Execution result"
execution=$(api_request GET "$project_path/runs/$run_id/execution")
jq '{
  runId,
  status,
  attempts: [.attempts[] | {
    caseIndex,
    status,
    outputs,
    errorCode,
    errorMessage,
    steps: [.steps[] | {
      stepId,
      stepType,
      status,
      durationMs,
      errorCode,
      errorMessage
    }],
    artifacts
  }]
}' <<<"$execution"

printf '\nRun details: %s%s/runs/%s/execution\n' "$API_BASE" "$project_path" "$run_id"
printf 'Application log: %s\n' "$DEV_LOG"

if [[ "$run_status" != "succeeded" ]]; then
  fail "YouTube run finished with status '$run_status'. YouTube may have shown a consent or bot-check page."
fi

log "YouTube automation succeeded"
