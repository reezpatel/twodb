/** Generated runner scripts. Secrets are passed only in Dispatch env, never interpolated into commands. */
export interface AttendeeDeployment {
  runner: string;
  key: string;
  port: number;
  image: string;
  maxBots: number;
  maxUptimeSeconds: number;
  botMemory: string;
  storage: "managed" | "external";
  djangoSecret: string;
  encryptionKey: string;
  postgresPassword: string;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3Secret: string;
  deepgramApiKey: string;
  apiKey: string;
  dbPort: number;
  redisPort: number;
}

/** This public, constant code creates the one project/API-key hash and optional provider credential. */
const ATTENDEE_INIT = `import os, hashlib
from accounts.models import Organization
from bots.models import Project, ApiKey, Credentials
org, _ = Organization.objects.get_or_create(name="TwoDB Attendee")
project, _ = Project.objects.get_or_create(name="TwoDB", organization=org)
project.concurrent_bots_limit_override = int(os.environ["ATTENDEE_MAX_BOTS"])
project.save()
key = os.environ["ATTENDEE_API_KEY"]
ApiKey.objects.get_or_create(key_hash=hashlib.sha256(key.encode()).hexdigest(), defaults={"project": project, "name": "TwoDB Toolkit"})
deepgram = os.environ.get("ATTENDEE_DEEPGRAM_KEY", "")
if deepgram:
    credential = project.credentials.filter(credential_type=Credentials.CredentialTypes.DEEPGRAM).first() or Credentials(project=project, credential_type=Credentials.CredentialTypes.DEEPGRAM)
    credential.set_credentials({"api_key": deepgram})
`;

export function deploymentEnv(value: AttendeeDeployment): Record<string, string> {
  return {
    ATTENDEE_KEY: value.key,
    ATTENDEE_PORT: String(value.port),
    ATTENDEE_DB_PORT: String(value.dbPort),
    ATTENDEE_REDIS_PORT: String(value.redisPort),
    ATTENDEE_IMAGE: value.image,
    ATTENDEE_MAX_BOTS: String(value.maxBots),
    ATTENDEE_MAX_UPTIME: String(value.maxUptimeSeconds),
    ATTENDEE_BOT_MEMORY: value.botMemory,
    ATTENDEE_DJANGO_SECRET: value.djangoSecret,
    ATTENDEE_ENCRYPTION_KEY: value.encryptionKey,
    ATTENDEE_PG_PASSWORD: value.postgresPassword,
    ATTENDEE_S3_ENDPOINT: value.s3Endpoint,
    ATTENDEE_S3_REGION: value.s3Region,
    ATTENDEE_S3_BUCKET: value.s3Bucket,
    ATTENDEE_S3_ACCESS_KEY: value.s3AccessKey,
    ATTENDEE_S3_SECRET: value.s3Secret,
    ATTENDEE_API_KEY: value.apiKey,
    ATTENDEE_INIT_CODE: ATTENDEE_INIT,
    ATTENDEE_DEEPGRAM_KEY: value.deepgramApiKey,
  };
}

export const attendeeStatusScript = `
set -eu
if [ -z "\${ATTENDEE_KEY:-}" ]; then
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then C=docker;
  elif command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1; then C=podman;
  else printf '{"state":"runtime_unavailable"}\n'; exit 0; fi
  printf '{"state":"runtime_ready","runtime":"%s"}\n' "$C"; exit 0
fi
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then C=docker;
elif command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1; then C=podman;
else printf '{"state":"runtime_unavailable"}\n'; exit 0; fi
names="api worker launcher scheduler postgres redis"
states=""
for part in $names; do
  state=$($C inspect -f '{{.State.Status}}' "twodb-attendee-$ATTENDEE_KEY-$part" 2>/dev/null || printf 'missing')
  states="$states,$part:$state"
done
if [ "$states" = ",api:running,worker:running,launcher:running,scheduler:running,postgres:running,redis:running" ]; then state=running; else state=partial; fi
printf '{"state":"%s","runtime":"%s","services":"%s"}\n' "$state" "$C" "\${states#,}"
`;

export const attendeeStopScript = `
set -eu
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then C=docker;
elif command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1; then C=podman;
else echo 'ERR neither Docker nor Podman is available' >&2; exit 3; fi
for part in api worker launcher scheduler; do $C stop "twodb-attendee-$ATTENDEE_KEY-$part" >/dev/null 2>&1 || true; done
printf 'stopped\n'
`;

export const attendeeEnsureScript = `
set -eu
fail() { printf 'ERR %s\n' "$1" >&2; exit 1; }
if [ "$ATTENDEE_PORT" = "$ATTENDEE_DB_PORT" ] || [ "$ATTENDEE_PORT" = "$ATTENDEE_REDIS_PORT" ] || [ "$ATTENDEE_DB_PORT" = "$ATTENDEE_REDIS_PORT" ]; then
  fail 'Attendee API, PostgreSQL, and Redis ports must be distinct'
fi
[ -n "$ATTENDEE_S3_ENDPOINT" ] || fail 'recording storage is not configured'
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  C=docker
  DOCKER_SOCKET=/run/docker.sock
  [ -S "$DOCKER_SOCKET" ] || fail 'Docker socket is unavailable for Attendee bot containers'
  export DOCKER_HOST=unix:///run/docker.sock
  DOCKER_GROUP=$(stat -c '%g' "$DOCKER_SOCKET")
elif command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1; then
  C=podman
  LAUNCHER_USER=root
  # Attendee's launcher uses the Docker SDK; rootless Podman supplies a compatible socket.
  # Root in this user-namespaced container is still the unprivileged runner user on the host.
  DOCKER_SOCKET="/run/user/$(id -u)/podman/podman.sock"
  podman system service --time=0 "unix://$DOCKER_SOCKET" >/dev/null 2>&1 &
  for i in $(seq 1 30); do [ -S "$DOCKER_SOCKET" ] && break; sleep 1; done
  [ -S "$DOCKER_SOCKET" ] || fail 'Podman Docker-compatible API socket is unavailable'
  export DOCKER_HOST="unix://$DOCKER_SOCKET"
else
  fail 'neither Docker nor Podman is installed and reachable on this runner'
fi
prefix="twodb-attendee-$ATTENDEE_KEY"
volume="$prefix-data"
appdir="$HOME/.twodb/attendee-$ATTENDEE_KEY-app"
deployment_root="$HOME/.twodb/attendee-$ATTENDEE_KEY"
envfile="$deployment_root/private.env"
# A fresh deployment must not share loopback services. Once this instance owns
# any service, the start() reconciliation below decides what may be replaced.
fresh=false
if [ ! -f "$deployment_root/provisioned" ] && [ -z "$($C ps -aq --filter "name=^\${prefix}-" --format '{{.Names}}')" ]; then
  fresh=true
fi
if [ "$fresh" = true ]; then
  for candidate in "$ATTENDEE_PORT" "$ATTENDEE_DB_PORT" "$ATTENDEE_REDIS_PORT"; do
    ss -H -ltn "sport = :$candidate" | grep -q . && fail "Attendee loopback port $candidate is already in use"
  done
fi
mkdir -p "$deployment_root"
chmod 700 "$deployment_root"
# This is public source extracted from the image, not credentials. Rootless
# Podman's image application uid maps to a subuid, so it needs traverse/read access.
mkdir -p "$appdir"
chmod 755 "$HOME/.twodb" "$appdir"
umask 077
{
  printf 'DJANGO_SECRET_KEY=%s\n' "$ATTENDEE_DJANGO_SECRET"
  printf 'CREDENTIALS_ENCRYPTION_KEY=%s\n' "$ATTENDEE_ENCRYPTION_KEY"
  printf 'DATABASE_URL=postgres://attendee:%s@127.0.0.1:%s/attendee\n' "$ATTENDEE_PG_PASSWORD" "$ATTENDEE_DB_PORT"
  printf 'REDIS_URL=redis://127.0.0.1:%s/0\n' "$ATTENDEE_REDIS_PORT"
  printf 'AWS_ENDPOINT_URL=%s\n' "$ATTENDEE_S3_ENDPOINT"
  printf 'AWS_ACCESS_KEY_ID=%s\n' "$ATTENDEE_S3_ACCESS_KEY"
  printf 'AWS_SECRET_ACCESS_KEY=%s\n' "$ATTENDEE_S3_SECRET"
  printf 'AWS_DEFAULT_REGION=%s\n' "$ATTENDEE_S3_REGION"
  printf 'AWS_RECORDING_STORAGE_BUCKET_NAME=%s\n' "$ATTENDEE_S3_BUCKET"
  printf 'LAUNCH_BOT_METHOD=docker-compose-multi-host\n'
  printf 'BOT_CONTAINER_IMAGE=%s\n' "$ATTENDEE_IMAGE"
  printf 'BOT_LAUNCHER_USER=%s\n' "\${LAUNCHER_USER:-app}"
  printf 'BOT_MAX_SIMULTANEOUS_BOTS=%s\n' "$ATTENDEE_MAX_BOTS"
  printf 'CONCURRENT_BOTS_LIMIT=%s\n' "$ATTENDEE_MAX_BOTS"
  printf 'BOT_MAX_EXECUTION_SECONDS=%s\n' "$ATTENDEE_MAX_UPTIME"
  printf 'BOT_MEMORY_LIMIT=%s\n' "$ATTENDEE_BOT_MEMORY"
  printf 'BOT_CPU_QUOTA=100000\nBOT_CPU_PERIOD=100000\n'
  printf 'BOT_HOST_CODE_PATH=%s\nBOT_CONTAINER_AUTO_REMOVE=true\n' "$appdir"
  printf 'DOCKER_HOST=%s\n' "$DOCKER_HOST"
  printf 'PULSE_SERVER=\n'
  printf 'DISABLE_SIGNUP=true\nDEBUG=false\nDJANGO_SETTINGS_MODULE=attendee.settings.production\nSITE_DOMAIN=localhost\nDJANGO_SSL_REQUIRE=false\nPOSTGRES_SSL_REQUIRE=false\nDISABLE_EMAIL=true\nALLOWED_HOSTS=127.0.0.1,localhost\n'
} > "$envfile.tmp"
mv "$envfile.tmp" "$envfile"
# The stock ephemeral launcher bind-mounts its source tree into each bot. Materialize
# the exact pinned image's application tree; an empty host directory would break bots.
mkdir -p "$appdir"
image_id=$($C image inspect -f '{{.Id}}' "$ATTENDEE_IMAGE" 2>/dev/null || true)
[ -n "$image_id" ] || { $C pull "$ATTENDEE_IMAGE" >/dev/null || fail 'could not pull the Attendee image'; image_id=$($C image inspect -f '{{.Id}}' "$ATTENDEE_IMAGE"); }
if [ ! -f "$appdir/.twodb-image" ] || [ "$(cat "$appdir/.twodb-image")" != "$image_id" ]; then
  mkdir -p "$appdir.next"
  rm -rf "$appdir.next"
  mkdir -p "$appdir.next"
  chmod 755 "$appdir.next"
  source_id=$($C create --entrypoint /bin/true "$ATTENDEE_IMAGE")
  trap '$C rm -f "$source_id" >/dev/null 2>&1 || true' EXIT
  $C cp "$source_id:/attendee/." "$appdir.next/" || fail 'could not extract the Attendee application tree'
  $C rm -f "$source_id" >/dev/null
  trap - EXIT
  printf '%s' "$image_id" > "$appdir.next/.twodb-image"
  rm -rf "$appdir.old"
  [ ! -d "$appdir" ] || mv "$appdir" "$appdir.old"
  mv "$appdir.next" "$appdir"
  rm -rf "$appdir.old"
fi
$C volume inspect "$volume" >/dev/null 2>&1 || $C volume create "$volume" >/dev/null
start() {
  part=$1; shift
  name="$prefix-$part"
  state=$($C inspect -f '{{.State.Status}}' "$name" 2>/dev/null || printf missing)
  current=$(cat "$deployment_root/$part.environment" 2>/dev/null || true)
  desired=$({ sha256sum "$envfile" "$appdir/.twodb-image"; printf '%s\n' "$part $*"; } | sha256sum | cut -d " " -f 1)
  if [ "$state" = running ] && [ "$current" = "$desired" ]; then return; fi
  $C rm -f "$name" >/dev/null 2>&1 || true
  $C run -d --name "$name" --restart unless-stopped "$@" >/dev/null || fail "could not start $part"
  printf '%s' "$desired" > "$deployment_root/$part.environment"
}
if [ "$($C inspect -f '{{.State.Status}}' "$prefix-api" 2>/dev/null || printf missing)" != running ] && curl -fsS --max-time 1 "http://127.0.0.1:$ATTENDEE_PORT/api/v1/bots" >/dev/null 2>&1; then
  fail "Attendee API port $ATTENDEE_PORT is already in use"
fi
start postgres --network host --memory 1g -e POSTGRES_PASSWORD="$ATTENDEE_PG_PASSWORD" -e POSTGRES_USER=attendee -e POSTGRES_DB=attendee -e PGPORT="$ATTENDEE_DB_PORT" -v "$volume:/var/lib/postgresql/data" docker.io/library/postgres:16-alpine -c listen_addresses=127.0.0.1
start redis --network host --memory 256m -v "$prefix-redis:/data" docker.io/library/redis:7-alpine redis-server --port "$ATTENDEE_REDIS_PORT" --bind 127.0.0.1 --save ''
for i in $(seq 1 60); do $C exec "$prefix-postgres" pg_isready -U attendee -p "$ATTENDEE_DB_PORT" >/dev/null 2>&1 && break; sleep 1; done
$C exec "$prefix-postgres" pg_isready -U attendee -p "$ATTENDEE_DB_PORT" >/dev/null 2>&1 || fail 'PostgreSQL did not become ready'
# Initialization must succeed before the API starts. It stores only the project API key hash.
for i in $(seq 1 3); do
  if $C run --rm --name "$prefix-init" --network host --env-file "$envfile" -e ATTENDEE_API_KEY -e ATTENDEE_MAX_BOTS -e ATTENDEE_DEEPGRAM_KEY -e ATTENDEE_INIT_CODE --entrypoint bash "$ATTENDEE_IMAGE" -c 'python manage.py migrate --noinput && python manage.py collectstatic --noinput >/dev/null && printf "%s" "$ATTENDEE_INIT_CODE" | python manage.py shell'; then
    initialized=true
    break
  fi
  sleep 5
done
[ "\${initialized:-false}" = true ] || fail 'Attendee migrations/project initialization failed'
# Verify the exact configured S3 endpoint from a container before any real bot can use it.
if ! $C run --rm --name "$prefix-s3check" --network host --env-file "$envfile" "$ATTENDEE_IMAGE" python -c 'import boto3,os; boto3.client("s3").list_objects_v2(Bucket=os.environ["AWS_RECORDING_STORAGE_BUCKET_NAME"],MaxKeys=1)'; then
  fail 'Attendee could not access its configured recording storage'
fi
start api --network host --memory 1g --env-file "$envfile" -e PULSE_SERVER= -e STATIC_ROOT=/tmp/attendee-staticfiles --entrypoint bash -v "$appdir:/attendee:ro" "$ATTENDEE_IMAGE" -c 'mkdir -p "$STATIC_ROOT"; python manage.py collectstatic --noinput >/dev/null; exec gunicorn attendee.wsgi:application --bind 127.0.0.1:'"$ATTENDEE_PORT"' --workers 2 --threads 2 --timeout 120 --access-logfile -'
start worker --network host --memory 1g --env-file "$envfile" --entrypoint celery -v "$appdir:/attendee:ro" "$ATTENDEE_IMAGE" -A attendee worker -l INFO --concurrency=1 -Q celery
start launcher --network host --memory 512m --env-file "$envfile" -e DOCKER_HOST -v "$appdir:/attendee:ro" \${LAUNCHER_USER:+--user "$LAUNCHER_USER"} \${DOCKER_GROUP:+--group-add "$DOCKER_GROUP"} -e ATTENDEE_MAX_BOTS -e ATTENDEE_MAX_UPTIME -e ATTENDEE_DEEPGRAM_KEY -e ATTENDEE_API_KEY -v "$DOCKER_SOCKET:$DOCKER_SOCKET" "$ATTENDEE_IMAGE" celery -A attendee worker -l INFO --concurrency=1 -Q bot_launcher_vm
# The launcher may run as root inside a user-namespaced Podman container; this is
# still the unprivileged runner user on the host, with access to that user's socket.
# Fail before accepting bots if
# the launcher cannot create isolated containers (not merely when the CLI works on host).
$C exec "$prefix-launcher" python -c 'import docker; docker.from_env().ping()' || fail 'Attendee launcher cannot access the Docker-compatible API; check socket group permissions'
start scheduler --network host --memory 512m --env-file "$envfile" --entrypoint python -v "$appdir:/attendee:ro" "$ATTENDEE_IMAGE" manage.py run_scheduler --interval 60
for i in $(seq 1 120); do
  code=$(curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Token $ATTENDEE_API_KEY" "http://127.0.0.1:$ATTENDEE_PORT/api/v1/bots" || true)
  [ "$code" = 200 ] && { : > "$deployment_root/provisioned"; printf '{"state":"running","runtime":"%s"}\n' "$C"; exit 0; }
  sleep 1
done
fail 'Attendee API did not become ready within 120 seconds'
`;
