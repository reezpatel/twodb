# twodb-server

The program that runs on the server: `twodb`. It reads the settings, starts the plugins, and answers apps and scripts.

## Start it

```sh
cp .env.sample .env      # fill it in; it explains each setting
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

Plugins are compiled in. Add the crate to `Cargo.toml`, and the plugin to `src/main.rs`:

```text
twodb_server::program(|k| k.plugin::<Example>())
```

## Addresses

| Address | What |
|---|---|
| `POST /rpc` | One call, or up to 50 in a list |
| `/ws` | The same calls over one connection |
| `POST /sync` | Offline tables: one request of `db_sync::Device`, packed. Needs the key of a device; API keys give `interactive_only` |
| `/auth/..` | [The sign-in page](../twodb-signin/README.md) |
| `/health` | 200 if the databases can be read |

## Calls

JSON-RPC 2.0, with the key in the header `Authorization: Bearer tdb_..`. **The key decides the workspace.**

```json
{ "jsonrpc": "2.0", "id": 1, "method": "example.create", "params": { "title": "Hi" },
  "scope": { "spaces": ["01K8Z3N5QW7V2M4T6R8Y0B1CDE"] } }
```

- `scope.spaces`: the selected spaces. Some methods need them.
- `session`: needed for `kernel.account.*`, `kernel.admin.*` and methods for super admins. Apps get it when the user signs in; it lasts 10 minutes. The first two work without a key.
- Without an `id`, there is no reply.
- An error looks like `{"code": -32000, "message": "..", "data": {"code": "example.title_too_long", "data": {"most": 20}}}`. Programs should look at `data.code`; it never changes.

A method that streams sends its pieces first, and then the normal reply:

```json
{ "jsonrpc": "2.0", "method": "kernel.piece", "params": { "id": 1, "piece": 42 } }
```

- **Over `/ws`,** other calls go on meanwhile. `kernel.cancel` with `{"id": 1}` stops a call; it then gets no reply.
- **Over `/rpc`,** it answers with server-sent events. Close the connection to stop it.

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
| Requests to the sign-in page from one address | 2 a second, 100 at once |
| Calls running in one `/ws` connection | 64 |
| Size of a request | 1 MB, for `/sync` 64 MB. Files go to S3 directly |
| Time for a call that does not stream | 60 seconds |

- "At once" is what a caller may use up after being quiet.
- Too much gives `too_many_requests` with the seconds to wait.
- Set `TWODB_BEHIND_PROXY=true` behind a proxy. Otherwise everybody counts as one address.

## How it is protected

- Methods that are not public do not exist from outside.
- Web pages cannot call `/rpc`, `/ws` or `/sync`; anything with an `Origin` is refused.
- An open connection or stream ends within 20 seconds after its key is removed, with the code 4401 on `/ws`.
- Internal errors are written to the log, and the caller only learns that something went wrong.
- What super admins do is in `kernel.admin.log`.
- It speaks plain HTTP. Put a proxy with HTTPS in front.

## Not there yet

Apps are not told when something new happens; they have to ask with `/sync`.

## Tests

They start real servers. The TypeScript test needs the compiler:

```sh
TSC=$(which tsc) cargo test -p twodb-server
```
