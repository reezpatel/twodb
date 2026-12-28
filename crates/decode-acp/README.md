# decode-acp

Our coding agent as a program. It speaks the [Agent Client Protocol](https://agentclientprotocol.com) on standard input and output, so Zed and other editors can use it, and so can the worker of Decode.

It is [`agent-acp`](../agent-acp) with [`agent-tools`](../agent-tools), MCP servers and the files of a folder that say how to work in it.

**It asks for no approval.** Every tool acts at once, with the rights of whoever started it. An MCP server in the `.mcp.json` of a folder starts as soon as a session is opened there.

## In Zed

1. Build it: `cargo build --release -p decode-acp`
2. Write `~/.config/decode-acp/settings.json`, and `chmod 600` it:

```json
{ "address": "https://openrouter.ai/api/v1", "key": "sk-..", "model": "anthropic/claude-sonnet-4.5" }
```

3. In the settings of Zed:

```json
{ "agent_servers": { "Decode": { "type": "custom", "command": "/path/to/decode-acp", "args": [], "env": {} } } }
```

4. Begin a thread with `Decode` in the agent panel. If something is wrong, `dev: open acp logs` shows it.

## Options

| Option | Does |
|---|---|
| `--config <file>` | The settings. Usually `~/.config/decode-acp/settings.json` |
| `--settings-fd <n>` | Reads the same JSON from this open pipe instead, and closes it. For the worker: the key is then in no file, environment or command line |
| `--data <folder>` | Usually `~/.local/share/decode-acp`, on a Mac `~/Library/Application Support/decode-acp` |
| `--alone` | Waits until no other one with this option uses the same data, at most 15 seconds. For the worker: one that is just ending may still have a session open |
| `--no-commands` | See [below](#without-commands) |
| `--log <level>` | `off`, `error`, `warn` (usual), `info`, `debug`, `trace`. On standard error |
| `--version`, `--help` | |

`XDG_CONFIG_HOME` and `XDG_DATA_HOME` change the usual places.

## Settings

Only `address` is needed. What is not known does nothing, and is told.

| Name | |
|---|---|
| `address` | Of TwoRouter or any provider with the API of OpenAI, with its version, e.g. `https://api.openai.com/v1`. Without encryption only to this computer and private addresses |
| `key` | |
| `key_command` | Prints the key, if there is no `key`, e.g. `pass show openrouter` |
| `model` | The usual one. Otherwise the first of the provider |
| `effort` | `off`, `low`, `medium`, `high` or `max` |
| `models` | `[{ "id": "..", "name": "..", "context": 200000, "max_output": 32000 }]`, for what the provider does not tell. If nothing is known, the context counts as 128,000 tokens |
| `model_names` | `{ "sonnet": "anthropic/claude-sonnet-4.5" }`: what sub-agents mean by such a name |
| `instructions` | For every session |
| `mcp_servers` | As in `.mcp.json` |
| `near_servers` | Addresses of MCP servers that may be in the private network [without commands](#without-commands), exactly as they are given |
| `skills`, `agents`, `prompts` | Lists of further folders |
| `zone` | For pokes and the date, e.g. `Asia/Kolkata`. Usually that of the computer |

`mcp_servers` can also be written `mcpServers`.

## Files it reads

They are read when a session is opened. What cannot be read is left out, and a note in the session says why.

| File | Use |
|---|---|
| `AGENTS.md`, otherwise `CLAUDE.md` or `.claude/CLAUDE.md` | Instructions, from the top of the repository down to the folder. `@file` in a `CLAUDE.md` adds that file. 40,000 bytes of each, 120,000 in all |
| `.agents/skills/*/SKILL.md`, `.claude/skills/*/SKILL.md` | Skills. The model loads one when it needs it, or you do with `/name` |
| `.agents/agents/*.md`, `.claude/agents/*.md` | Sub-agents |
| `.claude/commands/**/*.md` | Prompts, as `/name` or `/folder:name` |
| `.mcp.json` | MCP servers, with `${VAR}` and `${VAR:-otherwise}` |

- All but the first are also looked for in the folders above, up to the top of the repository. Skills, sub-agents and prompts also in the home folder.
- **Same name:** the nearest one counts: folder, folders above, home, settings. MCP servers of the editor come before all others.
- **Files made for Claude Code** work: `Read`, `Bash`, `Edit` and so on become our tools. `Bash(git diff)` counts as the whole tool. For a model such as `sonnet`, which only Claude Code knows, the sub-agent uses the model of the session, and a note says so, unless `model_names` tells what is meant. Commands in a prompt (`` !`git status` ``) are not run before: the model is asked to run them.

## Instructions

A session begins with our own short text, then the surroundings, the instructions of the settings, and those of the folder. A sub-agent gets its own text instead of ours.

The date is the day on which the session **began**. If it changed during the session, the provider could not use its cache any more. The text says so, and `date` tells the time.

## Given with a session

A client can give more for one session, in `_meta["io.twodb/session"]` of `session/new`, `load` and `resume`. What is found in files and settings counts more. It is not saved, so it is given each time.

| | |
|---|---|
| `skills` | Folders, each with a `SKILL.md` |
| `mcp_servers` | As in `.mcp.json` |
| `agents` | Sub-agents: `name`, `description`, `instructions`, `model`, `tools`. With `skills` or `mcp_servers`, it has these in place of those of the session. `own_skills` and `own_mcp_servers` are only for it, and always there |
| `hidden` | Skills that are really in this folder are not used if they are found elsewhere, for example over a link in the home folder |
| `notes` | Shown to the user |

## MCP servers

- Programs over standard input and output, and servers with an address (streamable HTTP). No sign-in with a browser.
- All start at the same time and have 15 seconds. One that does not work becomes a note.
- One that ended is started again at its next call. The call in which it ended is not repeated, as nobody knows what it did.
- They end with their session. Each program runs below a small one, `decode-acp hold`, which ends it and everything it started, also if `decode-acp` is killed. Only what makes a group of its own, e.g. with `setsid`, is not reached.
- A tool is called `mcp__server__tool`. If that has more than 64 characters or strange ones, a part of its hash is added.
- What a server says about its use (`instructions`) comes at the end of the instructions of the session, up to 30,000 characters.
- `readOnlyHint` changes nothing. Tools that only read run several at once, and again after a crash, and a wrong hint would then do something twice.

## Without commands

With `--no-commands`, no program is ever started: not by `shell`, not for a poke, not for an MCP server, not for the key. Further:

- Only files in the folder of the session are reached. Links that lead out are refused. Folders above and the home folder are not read, except folders named in the settings.
- `fetch` and MCP servers do not reach the private network.
- A `.mcp.json` cannot use variables of the environment. The agent could write that file itself and send them away.

`--data` must not be in the folder of a session then.

## Data

| | |
|---|---|
| `sessions.db` | The sessions |
| `outputs/` | Long results of tools. Deleted with their session, or after 30 days |
| `inspector.db` | Each request to a model, exactly as it was sent, with its reply, for 3 days and at most 1 GB. Equal parts are there only once |

Only this user can read it. Several programs can use the same folder, but not the same session at the same time.

```sh
decode-acp inspect                    # sessions that have requests
decode-acp inspect <session>          # each request, with what is new since the one before
decode-acp inspect <session> --json   # all of it, one line for each request
decode-acp inspect <session> --heads  # the same without requests and replies
decode-acp inspect <session> --request <id>
```

## End

When its input is closed, or with `SIGTERM`, `SIGINT` or `SIGHUP`, it leaves its turns open, ends what it started, and is gone within 5 seconds. Once the session is loaded again, a turn goes on, and the model learns that its command was stopped. If `decode-acp` is killed instead, it learns that the result is not known.
