# Attendee connector (private runner deployment)

Toolkit's `attendee` template deploys one Attendee project to a selected Dispatch runner.
It is designed for a private network: the API, PostgreSQL and Redis bind to loopback and
all bot API calls go through Dispatch's runner proxy.

## Configuration

1. Select an online runner with a working **Docker or Podman** daemon. The ephemeral
   bot launcher needs the Docker-compatible API socket, not just the CLI. The runner
   also needs `ss` and `curl` for loopback preflight/readiness checks.
2. Choose **TwoDB managed recording storage** or **external S3-compatible storage**.
3. Optionally configure the API/PostgreSQL/Redis loopback ports, concurrent bot limit,
   bot memory and maximum uptime, and a Deepgram API key. Transcription can be disabled
   per bot when no provider key is configured.
4. Save the instance and invoke its `start` tool. Provisioning is a Dispatch job; poll
   `get_status` until it is running. Saving does not implicitly migrate a storage backend.
   Saving also does not contact the Attendee API: an unprovisioned instance reports
   `action_required` rather than treating the missing API as a 502.
5. Use distinct, unused loopback ports for each Attendee instance and any other local
   PostgreSQL/Redis installation. External S3 buckets must already exist and be reachable
   with the configured recording-scoped credentials; the connector does not create them.
   The selected Attendee image must be pullable or already present on the runner.

Managed storage is issued by Console per workspace and connector instance. Its derived
S3 credentials cannot access another instance's prefix or the master bucket. Deleting the
connector revokes future access but does not delete recordings. Switching storage backends
requires a new instance; there is no implicit recording migration.

External storage should use a dedicated bucket/prefix and recording-scoped credentials.
The external S3 endpoint must be reachable from the runner. For managed storage, the
Console public URL must also be reachable from the runner, or set the optional
runner-reachable managed-storage origin. This rewrites only the endpoint origin, not its
scope path.

## Deployment behavior

- PostgreSQL data and generated project/API/encryption secrets persist across updates.
- The pinned Attendee application tree is extracted from the selected image for the
  stock ephemeral launcher to mount into each isolated bot container. It is kept
  separate from the `0600` credential file and read-only in application services.
- The private API uses Gunicorn on `127.0.0.1`; scheduled-bot processing, background
  worker and ephemeral launcher run as separate services. Static files use a writable
  temporary directory. Only the launcher gets the Docker-compatible socket; on rootless
  Podman it uses container-root mapped to the runner's unprivileged user namespace.
- Service arguments are fingerprinted along with configuration so port or runtime
  changes restart affected services. Volumes and reconciliations are idempotent on
  both Docker and Podman.
- Bot memory defaults to 2 GiB, CPU quota to one CPU, concurrency to two and maximum
  runtime to four hours.
- `stop` stops application services but retains the project database and recordings.

## Tools and safety

The connector exposes the core bot tools: list/create/get/update, scheduled-only delete,
confirmed leave, transcript, recording, participants, participant events, chat and status.
`create_bot` requires a fresh `confirmed: true` after the user approves the exact meeting,
bot name, recording intent and schedule. `leave_bot` also requires explicit confirmation.
Changing a scheduled bot's meeting URL requires confirmation.

Meeting URLs (which may contain join credentials) are not returned by safe bot summaries.
`get_recording` returns a fresh, short-lived URL only on explicit request. Transcript,
chat and media bytes are never broadcast.

## Events

Background polling emits `attendee.bot.state_changed`, `recording_ready`,
`transcription_completed`, `failed`, participant `joined`/`left`, and connector health
changes on the existing `toolkit.connector.event` bus and requested durable queues.
Payloads include stable `eventKey`, `occurredAt` and `source`. Durable delivery is
at-least-once: consumers must deduplicate by `eventKey`. Poll cursors are persisted;
terminal bots are retained briefly for late participant/artifact events and then expire
from polling state.

The initial implementation is private polling only. It does not configure webhooks,
calendar/OAuth, chat sending, media output, pause/resume or destructive media deletion.
Recordings remain retained until an explicit storage/admin deletion outside these core
bot tools.
