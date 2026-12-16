# Attendee connector (private runner deployment)

Toolkit's `attendee` template deploys one Attendee project to a selected Dispatch runner.
It is designed for a private network: the API, PostgreSQL and Redis bind to loopback and
all bot API calls go through Dispatch's runner proxy.

## Configuration

1. Select an online runner with a working **Docker or Podman** daemon. The ephemeral
   bot launcher needs the Docker-compatible API socket, not just the CLI.
2. Choose **TwoDB managed recording storage** or **external S3-compatible storage**.
3. Optionally configure the API/PostgreSQL/Redis loopback ports, concurrent bot limit,
   bot memory and maximum uptime, and a Deepgram API key. Transcription can be disabled
   per bot when no provider key is configured.
4. Save the instance and invoke its `start` tool. Provisioning is a Dispatch job; poll
   `get_status` until it is running. Saving does not implicitly migrate a storage backend.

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
  stock ephemeral launcher to mount into each isolated bot container.
- The private API uses Gunicorn on `127.0.0.1`; scheduled-bot processing, background
  worker and ephemeral launcher run as separate services.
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
