# twodb-worker

The program of Decode on each machine. It runs coding agents, keeps their sessions, and serves files, git, terminals and jobs of this machine to the apps. What an app can ask is in [`worker-api`](../../contracts/worker-api).

```sh
twodb-worker                # listens on 127.0.0.1:4820
twodb-worker key            # prints the key that an app needs
twodb-worker login app.twodb.io    # signs in the one that is running; shows a code to enter in the browser
twodb-worker status, logout
```

| Option | |
|---|---|
| `--data <folder>` | Usual: `~/.local/share/twodb-worker`, on a Mac `~/Library/Application Support/twodb-worker`. One worker for each folder |
| `--config <file>` | Usual: `~/.config/twodb-worker/settings.json`, which does not have to exist |
| `--listen <address>` | Only addresses of this machine itself. With port 0 the system chooses; `address` in the data folder has the result |
| `--no-commands` | Nothing starts a program: no terminals, jobs, commits, pushes or other agents |
| `--log <level>` | `off`, `error`, `warn`, `info` (usual), `debug` or `trace`, on standard error |

It needs `twodb-holder` and `decode-acp` next to it or in the `PATH`. `SIGTERM`, `SIGINT` and `SIGHUP` end it in order; **terminals and jobs go on**, and the next worker finds them again.

## Settings

```json
{
  "name": "Divine",
  "origins": ["https://app.example.com"],
  "decode": { "address": "http://127.0.0.1:11434/v1", "key": "..", "model": "qwen3-coder" },
  "agents": [{ "id": "other", "name": "Other agent", "command": "other-agent", "args": ["--acp"] }],
  "prompts": [{ "name": "review", "description": "Looks at my changes", "text": "Review the changes in git." }],
  "away": false
}
```

| Setting | |
|---|---|
| `name` | Of this machine, for the apps |
| `listen`, `commands` | As the options. `"commands": false` counts also without the option, never the other way round |
| `remote` | Where apps on other machines connect. `auto` (usual): port 4821 of the address in a private network such as NetBird or Tailscale (100.64.0.0/10), if there is one. `off`, or an address. Only while it is signed in to a TwoDB server |
| `remote_address` | What apps use instead of `remote`, if that is inside of a container |
| `origins` | Web pages that may connect. Apps send no origin and are not in this list |
| `root` | Only folders in here can be used |
| `editor` | Another program `code-server` than the one that is installed or that the worker gets itself |
| `decode` | Settings of [`decode-acp`](../decode-acp) |
| `agents` | Other programs that speak ACP. `env` adds to their environment; `"single": true` if one can have only one session |
| `prompts` | Offered as `/name` |
| `away` | Questions are answered with the first option, as nobody is there |
| `hide` | More names of the environment that no program gets. Names with `TWODB_` never get there |

`decode`, `agents`, `prompts` and `away` count within a few seconds after a change, the others after a restart.

## Connections

`ws://<address>/api/ws` speaks JSON-RPC 2.0, as [`twodb-server`](../twodb-server) does: `kernel.piece` for methods that stream, `kernel.cancel` to end one.

- **The key** is made at the first start and lies in `key` in the data folder, only for this user. It comes in the header `Authorization: Bearer ..`, or in the first message `worker.sign_in`, together with the name of the device. Never in the address. **Whoever has it can run everything on this machine that the user can.**
- To get a new key, stop the worker and delete the file.
- **Web pages** can reach addresses of the same machine, and browsers always tell where a page is from. So every origin that is not in the settings is refused, also with the right key.
- **A lost connection** ends what streams, but no call that was started: a commit is finished. An app comes back and says what it has: the number in the log, or how many bytes of an output.
- What is typed into a terminal and the messages of a session are done in the order in which they come. Other calls run at the same time.

### From other machines

```text
app ── "a ticket for this worker" ──► TwoDB server
app ── ticket ──► worker ── "whose is it?" ──► TwoDB server
```

- **Always encrypted**, with a certificate that the worker makes itself. The list of workers on the server has its fingerprint, and [`worker-client`](../worker-client) accepts no other.
- **Only the owner of the worker** comes in, and an app never shows it a key that would work elsewhere. The key of the worker itself does not count here.
- A ticket counts for 10 minutes, then the app sends another one over the open connection. So a device that was removed on the server is soon out.
- **When the worker cannot reach the server**, an app gets in with the key from an earlier visit, up to 30 days after its last ticket. A key without a fresh ticket is worth nothing while the server can be reached.
- After signing out or signing in again, all these keys are over.
- The website of Decode comes through the server, which passes everything on without keeping it.

### The editor

`worker.editor.open` starts [code-server](https://github.com/coder/code-server), and gives a key. Whoever shows it with `Authorization: Bearer` reaches the editor at `/editor/`, with HTTP and WebSockets.

- **Nobody has to install it.** If there is no `code-server` on the machine, the worker gets a fixed version from its releases on GitHub when somebody opens the editor for the first time: about 220 MB, and 610 MB on the disk. It is used only if its checksum is the one in `src/wire/install.rs`, and lies in `editor/program` of the data folder. A new worker with a newer version replaces it. `worker.editor.prepare` begins this and tells how far it is.
- On NixOS, programs from elsewhere need `programs.nix-ld.enable`; otherwise install `code-server` from nixpkgs.
- code-server itself listens only on a socket that no other user can open, without a password and without the configuration of the user.
- The key counts for one app, and only as long as this app may be here at all. It cannot be used for anything else.
- Nothing about the hub goes there: only the cookies of the editor itself are passed on.
- It ends with the worker, or an hour after the last page was closed, and is started again when it is needed. **Terminals inside it end with it**; those of Decode go on.
- A browser needs an address without a key. [`worker-client`](../worker-client) makes one for apps, and the server one for the website.

| Limit | |
|---|---|
| One message | 28 MB, before signing in 8 KB |
| Signing in | 10 seconds |
| Connections | 100, and 20 that have not signed in, the same number again from other machines |
| Requests at once | 64 for each connection |
| Silence | 90 seconds. The worker pings every 30 |

## Signed in to a TwoDB server

An app calls `worker.hub.sign_in` with the address of the server and shows the code; the user allows it there. The worker gets a key that is [limited](../../contracts/decode-api) to `decode`, `tworouter` and receiving jobs of `dispatch`, and keeps a copy of what it needs, so everything works offline too.

| What it brings | |
|---|---|
| Shared instructions, prompts, skills, sub-agents, MCP servers and their secrets | For every session, with its next message. What [counts](../../plugins/decode/server/README.md#where-something-counts) for the folder. **What this machine has under the same name counts more** |
| Models | TwoRouter of the server, unless `decode.address` is set here |
| Memory | An MCP server on this machine, `/mcp`. Each session has a key of its own for it, so it reaches only its folder and itself |
| Folders | They are in the list of the server. One that is removed there: its sessions go to the archive |
| Jobs | Every member of the workspace can run commands here through [Dispatch](../../plugins/dispatch), unless commands are off. The worker notes each one before it starts it, so none is started twice |

`decode-acp` gets the shared instructions, prompts and models as its settings, and skills, MCP servers and sub-agents [with each session](../decode-acp/README.md#given-with-a-session). Other agents get the MCP servers through ACP, and the shared instructions with the memory server. If something changes, or the folder goes into another space, a session has it with its next message.

**Skills for other agents**, such as Claude Code, if this is switched on for a skill:

- One for all is a link in `~/.claude/skills` and `~/.agents/skills`. They also have it in a terminal.
- One for spaces is in a folder that they get with the session (`additionalDirectories`), as `.claude/skills/<name>`. Claude Code reads it. Antigravity takes such folders too, but whether it finds skills there was not tried.
- A skill of the user with the same name stays. Only links that lead to our copy are ever removed.
- With `--no-commands` there are no links.

A session that waits, is done or failed, and that nobody looked at within 8 seconds, is told to the server, which sends its owner a [notification](../../plugins/decode/server/README.md#workers). It gets the title, nothing else of the chat.

## Parts

| Folder | |
|---|---|
| [`sessions`](src/sessions) | Agents, the log, status, questions, queue, pokes |
| [`folder`](src/folder) | Files, search, git, checkpoints |
| [`hub`](src/hub) | The TwoDB server: signing in, the copy of shared settings, memory |
| [`wire`](src/wire) | Connections, terminals and jobs, and what the others need from each other |

`sessions`, `folder` and `hub` do not know each other. What a session needs from outside is the trait `Around`; `wire` fills it: the state of the folder is saved before each message, lines, changes and uploads get into a prompt, and jobs end with their session.

Another way of signing in belongs in [`wire/door.rs`](src/wire/door.rs), the only place that knows who may come in.

## In the data folder

| | |
|---|---|
| `id`, `key`, `lock`, `address`, `certificate.pem` | Of this worker. `address` is there while it runs |
| `apps.json` | Which apps on other machines have a key, only with the hash of it |
| `sessions` | All sessions with their log. **There is no other copy**, so back it up |
| `folders` | List of folders, uploads |
| `hub` | Copy of the shared settings and the memory; the key of this worker in a file only for this user |
| `holder` | Terminals and jobs, see [`twodb-holder`](../twodb-holder) |
| `outputs` | Long outputs of commands for pokes |
| `dispatch` | Which jobs of the server were started here, for 30 days |

## In a container beside the server

[`docker/Dockerfile`](docker/Dockerfile) is the worker for the website of Decode: `--no-commands`, only files below `/projects`, a user of its own, and nothing of the server in it. Without commands an agent reads, searches and changes files, but no program can be started, whatever a setting or skill says.

```yaml
services:
  worker:
    image: ghcr.io/<owner>/twodb-worker:X.Y.Z
    read_only: true
    tmpfs: /tmp
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    mem_limit: 2g
    volumes: [worker-data:/data, worker-projects:/projects]
```

Once: `docker compose exec worker twodb-worker --data /data login app.twodb.io`.

## Run it as a service

systemd stops everything that a service has started, also `twodb-holder`, unless told otherwise. So either the holder gets a service of its own (`twodb-holder --data <data>/holder`), or the one of the worker gets `KillMode=process`. Each release has the three programs for Linux and Mac as `twodb-worker-<version>-<system>.tar.gz`.
