# Toolkit

Central host for external MCP servers and API tool connectors. **Status: v1 in
progress.** Two surfaces:

1. **MCP** — user-registered external MCP servers (any http/sse endpoint),
   space-scoped. Ported from Artisan's MCP config (Artisan keeps its own copy
   until it migrates).
2. **Connectors** — code-owned templates (**Planes**, **AI Runner**,
   **Browserless**, and **Reddit**) that users configure instances of (many per template, each with its
   own config + space scope). Each instance exposes:
   - **Commands** — execution tools other apps invoke over the API
     (`POST /apps/toolkit/api/tools/:toolId/invoke` → `{ output }`);
   - **Broadcasts** — background activity (poller) emitting events other apps
     listen to (`GET /events`, SSE at `/events/stream`, pg_notify on the
     core-async channel) or consume durably by **requesting a queue**
     (`POST /queues`, `POST /queues/:instanceId/:name/next`) — broadcasts can
     be dropped, queues can't. For reliable worker consumption, use `claim`
     with `ack`, `nack`, and `heartbeat`: claims lease the oldest pending or
     expired item, return a token, and increment `attempts`. `next` remains
     the legacy immediate-delivery API.

Shape: `backend+webapp`. Before writing routes read `AGENTS.md`; endpoints are
declared in `src/manifest.ts` first (run `pnpm gen:docs`).

## Instance status

Every connector instance has a status (`healthStatus`), shown in the UI and set by
health checks, commands and the poller:

| status                | meaning                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`                  | reachable / working                                                                                                                     |
| `running` / `stopped` | the connector manages a process (e.g. the Browserless container) and it is up / deliberately down                                       |
| `action_required`     | a human has to do something (e.g. log in). Not an error: commands answer HTTP 409 until it is done, and recover on their own once it is |
| `error`               | unexpected failure                                                                                                                      |

A template signals the last two from `healthCheck`/`execute` by throwing `ActionRequiredError`
(→ `action_required` + 409); `healthCheck` can return `{ status: "running" }`; commands can call
`rt.setStatus(...)`. Saving an instance whose check says `action_required` still saves it.

## Document converter setup (Office → PDF on a runner)

**Connectors → Available → Document converter → Connect.** Pick the Dispatch **runner** (Docker
required, same as Browserless). Saving pulls `gotenberg/gotenberg:8` (~1 GB, LibreOffice inside),
starts it on `127.0.0.1:<port>` of the runner (default 3310) and marks the instance `running`.

`convert({ key, outputKey })` turns docx/doc/xlsx/xls/pptx/ppt/odt/ods/odp/rtf into a PDF. Both
arguments are **storage keys** of the install's bucket: Toolkit presigns a GET for the input and a
PUT for the output (gateway `/registry/s3/presign`), and the runner downloads, converts and uploads
with those URLs. No file bytes pass through Toolkit or the calling app, and the signed URLs travel in
the exec environment, not the command line. Artisan calls this when a chat upload is an Office file;
with no enabled converter instance the upload is refused with a clear message.

## Browserless setup (headless Chromium on a runner)

**Connectors → Available → Browserless → Connect.** Pick the Dispatch **runner** (it needs
Docker, and the runner user must be allowed to use it). Saving pulls
`ghcr.io/browserless/chromium`, starts the container and marks the instance `running`. The
container listens on `127.0.0.1:<port>` of the runner only; Toolkit drives it by running
`docker`/`curl` on the runner through Dispatch. A random token and container key are generated
on first save.

Browser state (cookies, logins) is stored on the runner host in
`${XDG_CONFIG_HOME:-$HOME/.config}/twodb/browserless/<container key>/<profile>/`, so it survives
restarts and container recreation. Deleting the connector does not delete that folder.

Commands: `start`, `stop`, `restart`, `status`, `logs`, `login_info`, and
`run_script({ code, profile?, context?, timeoutMs? })`, which runs a Puppeteer module
(`export default async ({ page, context }) => ({ data, type: "application/json" })`) in a
persistent profile with a stealth, non-headless launch (plain headless Chrome gets blocked by
sites like Reddit). Chrome locks a profile directory, so calls on one profile run one at a time.

### Long-lived sessions and manual logins

`start_session({ code, profile?, context?, ttlMinutes? })` starts a script **without waiting for it**
(max 15 minutes) and returns a `sessionId`, an SSH tunnel command and the debugger URL. Follow it
with `session_status({ sessionId })` (running + open pages, or the finished result) and end it with
`cancel_session({ profile })`, which kills that profile's browser and clears the stale Chrome
profile lock a kill leaves behind. One session per profile; a second `start_session` on a busy
profile is refused (409). Site connectors build their login flow on this, so you rarely call it
directly. `login_info` explains the fully manual way (paste a script into the debugger).

For any login: sign in through the debugger live view (2FA, captchas), and do not browse the site
anonymously in that profile first; sites mark such profiles as bots.

## Reddit setup

Reddit's OAuth API is not used any more. The **Reddit** connector reads the account through a
logged-in browser profile of a Browserless connector:

1. Create a **Browserless** connector (above).
2. **Connectors → Available → Reddit → Connect**, pick that Browserless connector. The profile
   defaults to `reddit` (use another profile name per Reddit account).
3. The instance starts as **action required**. Run its **`start_login`** command: it opens Reddit's
   login page in the profile and returns an SSH tunnel command and the debugger URL. Open the
   tunnel, open the debugger, sign in by hand (captchas and 2FA need a human), then run
   **`check_login`** with the returned `sessionId` (or press **Check health**). The login session
   ends by itself once it sees you logged in. `cancel_login` aborts it.

If the session is lost, or Reddit challenges the browser, the instance goes back to
**action required** and its commands fail with HTTP 409 until someone logs in again. There are no
retries and no automatic logins. While it is action required, Toolkit re-checks it every hour, so it
clears by itself after you log in even if you forget `check_login`.

The instance exposes two tools (unchanged from the OAuth version):

- `get_saved_posts({ limit?, after? })` returns `{ posts, after, before, limit,
username }`. `limit` defaults to 25 and can be 1–100. Pass the returned `after`
  value as the next call's `after` parameter. Reddit's saved listing mixes posts
  and comments, so this tool filters out comments and a page may contain fewer
  than `limit` posts.
- `unsave_post({ postId })` accepts a post's `id`, `fullname` (`t3_…`), or Reddit
  post URL and removes it from saved items.

For example, an instance named `My Reddit` exposes the agent tools
`my_reddit_get_saved_posts` and `my_reddit_unsave_post`. Each call opens the page in a real
browser, so expect several seconds per call.
