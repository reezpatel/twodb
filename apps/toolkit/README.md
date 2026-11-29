# Toolkit

Central host for external MCP servers and API tool connectors. **Status: v1 in
progress.** Two surfaces:

1. **MCP** — user-registered external MCP servers (any http/sse endpoint),
   space-scoped. Ported from Artisan's MCP config (Artisan keeps its own copy
   until it migrates).
2. **Connectors** — code-owned templates (**Planes**, **AI Runner**, and
   **Reddit**) that users configure instances of (many per template, each with its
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

## Reddit setup

Create a Reddit app at <https://www.reddit.com/prefs/apps> (a **script** app is
recommended), then authorize it with a **permanent** refresh token and the
`identity history read save` scopes. In Toolkit, open **Connectors → Available →
Reddit → Connect** and enter the client ID, client secret (empty for an installed
app), and refresh token. Username is optional; Toolkit discovers it through
Reddit's `/api/v1/me` endpoint.

The instance exposes two tools:

- `get_saved_posts({ limit?, after? })` returns `{ posts, after, before, limit,
  username }`. `limit` defaults to 25 and can be 1–100. Pass the returned `after`
  value as the next call's `after` parameter. Reddit's saved listing mixes posts
  and comments, so this tool filters out comments and a page may contain fewer
  than `limit` posts.
- `unsave_post({ postId })` accepts a post's `id`, `fullname` (`t3_…`), or Reddit
  post URL and removes it from saved items.

For example, an instance named `My Reddit` exposes the agent tools
`my_reddit_get_saved_posts` and `my_reddit_unsave_post`.
