# twodb-server

The program that runs on the server: `twodb`. It reads the settings, starts the plugins, and answers apps and scripts.

## Start it

```sh
cp .env.sample .env      # fill it in; it explains each setting
pnpm install && pnpm build   # the website; it becomes part of the program
cargo run --release -p twodb-server -- --env .env
```

Docker can read the same file: `env_file: .env`. The environment wins over `--env`.

The first time, it prints a setup code. Open the address of the server, enter the code, and you are the super admin.

| Command | What it does |
|---|---|
| `twodb` | Runs the server. It stops cleanly on Ctrl+C or `docker stop`; calls and jobs that are running have 20 seconds. Give Docker 30: `stop_grace_period: 30s` |
| `twodb admin <command>` | For when nobody can sign in any more. Also works while the server runs |
| `twodb restored` | Once after putting back a backup, before the server starts. Apps then download everything again and keep their unsent edits |
| `twodb health` | For the health check of Docker |
| `twodb types <folder>` | Writes the TypeScript types |

Only one server can use a data folder at a time.

## Add a plugin

Plugins are compiled in. Add the crate to `Cargo.toml`, and the plugin to `plugins` in `src/lib.rs`:

```text
k.plugin::<TwoRouter>().plugin::<Example>()
```

A plugin that keeps files needs a file storage (`TWODB_S3_..`); without one, the server does not start. Only Engage is left out then, and the log says so. Tacktick and Cord run without one, but files cannot be added there.

## Addresses

| Address | What |
|---|---|
| `/` and everything else | [The hub](../../webapp/twodb-hub/README.md): the website to sign in and manage the server |
| `/api/decode/ws` | A connection to a worker of Decode, only for the website: a browser cannot reach it itself. The server gets the ticket for it. Once in each browser session, the user has to have signed in just now, as a worker can do everything on its machine. Nothing is kept or logged |
| `POST /api/decode/editor` | Starts the editor (code-server) of a worker for the website and gives its address, with the same rules. It is at `TWODB_EDITOR_URL`, which needs another name than the server: a page or an extension in the editor must be a stranger to it. Nothing else is there. The address has a secret in it and counts as long as this browser is signed in, at most 10 minutes after the last use. Without the setting there is no editor on the website |
| `/cord/..`, `/decode/..`, `/engage/..`, `/folio/..`, `/tacktick/..` | Websites of plugins ([Cord](../../webapp/cord/README.md), [Decode](../../webapp/decode/README.md), [Engage](../../webapp/engage/README.md), [Folio](../../webapp/folio/README.md), [Tacktick](../../webapp/tacktick/README.md)), with page rules of their own. That of Cord may also have a service worker, use camera and microphone, and reach LiveKit. 404 while the plugin is missing or switched off. The list is in `src/sites.rs` |
| `POST /api/rpc` | One call, or up to 50 in a list |
| `/api/ws` | The same calls over one connection |
| `POST /api/sync` | Offline tables: one request of `db_sync::Device`, packed. Needs the key of a device; API keys give `interactive_only`. One with limits gets only the plugins it reads, and other changes are refused with `key.limited` |
| `/api/x/<plugin>/..` | What a plugin offers to programs that expect a certain API, with a key as for calls |
| `/api/auth/..` | [Signing in](../twodb-signin/README.md) |
| `/api/health` | 200 if the databases can be read |

## Calls

JSON-RPC 2.0, with the key in the header `Authorization: Bearer tdb_..`. **The key decides the workspace.**

```json
{ "jsonrpc": "2.0", "id": 1, "method": "example.create", "params": { "title": "Hi" },
  "scope": { "spaces": ["01K8Z3N5QW7V2M4T6R8Y0B1CDE"] } }
```

- `scope.spaces`: the selected spaces. Some methods need them.
- `session`: needed for `kernel.account.*`, `kernel.admin.*` and methods for super admins. Apps get it when the user signs in; it lasts 10 minutes. The first two work without a key.
- The hub has a cookie instead of a key, and selects the workspace with `scope.workspace`. It needs no `session`. What gives lasting access or could lock somebody out works only for 10 minutes after signing in; later it gives `session.confirm`. The same goes for methods of plugins for super admins.
- Without an `id`, there is no reply.
- An error looks like `{"code": -32000, "message": "..", "data": {"code": "example.title_too_long", "data": {"most": 20}}}`. Programs should look at `data.code`; it never changes.

A method that streams sends its pieces first, and then the normal reply:

```json
{ "jsonrpc": "2.0", "method": "kernel.piece", "params": { "id": 1, "piece": 42 } }
```

- **Over `/api/ws`,** other calls go on meanwhile. `kernel.cancel` with `{"id": 1}` stops a call; it then gets no reply.
- **Over `/api/rpc`,** it answers with server-sent events. Close the connection to stop it.

The server's own methods are in [`src/api.rs`](src/api.rs). They manage spaces, members, invites, keys, the account, users, plugins and failed jobs.

## In TypeScript

```sh
twodb types ./types
```

```ts
import { Client } from "./types/client.ts";
import type * as kernel from "./types/kernel.ts";
import type * as example from "./types/example.ts";

const client = new Client<kernel.Methods & example.Methods>({ url: "https://twodb.example.com", key });
const [space] = await client.call("kernel.spaces", {});
try {
  await client.in(space.id).call("example.create", { title: "Hi" });
} catch (e) {
  if (client.failed("example.create", e, "example.title_too_long")) console.log(e.data.most);
}
for await (const n of client.stream("example.count", { to: 10 })) console.log(n);
```

This is for scripts. Apps talk to the server from their Rust side.

## Limits

| What | Limit |
|---|---|
| Calls with one key | 50 a second, 300 at once |
| Requests from one address | 100 a second, 1000 at once |
| Requests to `/api/auth` from one address | 2 a second, 100 at once |
| Calls running in one `/api/ws` connection | 64 |
| Size of a request | 1 MB, for `/api/sync` 64 MB. Files go to S3 directly |
| Time for a call that does not stream | 60 seconds |

- "At once" is what a caller may use up after being quiet.
- Too much gives `too_many_requests` with the seconds to wait.
- Set `TWODB_BEHIND_PROXY=true` behind a proxy. Otherwise everybody counts as one address.

## How it is protected

- Methods that are not public do not exist from outside.
- Only the own websites can call `/api/rpc` from a browser. Any other `Origin` is refused, and `/api/ws` and `/api/sync` refuse all.
- An open connection or stream ends within 20 seconds after its key is removed, with the code 4401 on `/api/ws`.
- Internal errors are written to the log, and the caller only learns that something went wrong.
- What super admins do is in `kernel.admin.log`.
- The pages of the hub can reach only this server. Those of plugins can also reach the file storage (`TWODB_S3_PUBLIC_ENDPOINT`), and nothing else.
- Browsers and proxies are told to keep no reply of `/api/rpc`.
- It speaks plain HTTP. Put a proxy with HTTPS in front.

## Not there yet

Apps are not told when something new happens; they have to ask with `/api/sync`.

## Tests

They start real servers. Some need more: the TypeScript compiler, and a browser with the websites built. Engage is tested with a made-up plugin (`tests/made_up`); `cord`, `engage_plan`, `engage_real`, `folio` and `tacktick` use the real ones and need `RUSTFS`, the path of a file storage. `engage_real` also needs `DOVECOT`, and the calls of `cord` need `LIVEKIT`, the path of a LiveKit server.

```sh
TSC=$(which tsc) CHROMIUM=$(which chromium) cargo test -p twodb-server
PICTURES=/tmp/hub CHROMIUM=$(which chromium) cargo test -p twodb-server --test hub   # also takes pictures; the same for engage
UPDATE=1 cargo test -p twodb-server --test types                                      # after changing src/api.rs
```
