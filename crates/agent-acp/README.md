# agent-acp

Offers the agents of [`agent-core`](../agent-core) over the [Agent Client Protocol](https://agentclientprotocol.com), version 1. It knows only the protocol. The program or plugin around it brings the store, the model and a `Host`, and it cannot reach the machine by itself.

```rust
use agent_acp::{Acp, Host, ModelChoice, Opened, Opening};
use agent_core::{MemoryStore, Settings, testing::{Say, Script}};
use std::sync::Arc;

struct Mine;
#[async_trait::async_trait]
impl Host for Mine {
    async fn open(&self, _: &Opening) -> agent_core::Result<Opened> {
        Ok(Opened { settings: Settings::new("some-model", "You are helpful."), commands: vec![], notes: vec![] })
    }
    async fn close(&self, _session: &str) {}
    async fn models(&self) -> Vec<ModelChoice> {
        vec![ModelChoice { id: "some-model".into(), name: "Some model".into(), ..Default::default() }]
    }
}

# tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap().block_on(async {
let acp = Acp::builder(Arc::new(MemoryStore::new()), Script::new([Say::text("Hello.")]), Arc::new(Mine)).name("mine", "1.0").build();
// Any pair of streams. A program: its standard input and output.
let (client, here) = tokio::io::duplex(64 * 1024);
let (input, output) = tokio::io::split(here);
# drop(client);
acp.serve(input, output).await?;
acp.leave().await;
# Ok::<(), agent_core::Error>(())
# }).unwrap();
```

| | |
|---|---|
| `Acp::serve` | Serves one client until it is gone. Several at once are fine, also in the same session |
| `Acp::leave` | The program ends: turns stay open and go on next time. Takes up to about 3 seconds |
| `Gone::Leave`, the usual one | When its last client goes, a turn is left open. It goes on when a client loads or resumes the session |
| `Gone::GoOn` | It goes on without a client, for plugins. The session closes once it has nothing to do and no poke waits |
| `AcpBuilder::folders(false)` | For a server without folders: what the client says about them is not looked at |

`Host` puts a session together: instructions, tools, commands, notes for the user. It also gets the MCP servers of the client, and has to start them itself.

## What a client can use

| Method | |
|---|---|
| `session/new`, `load`, `resume`, `list`, `close`, `delete`, `set_title` | `load` tells the whole conversation, `resume` nothing old. The list has no sub-agents and no empty sessions |
| `session/prompt` | Text, pictures, files as text, links. A second one while the agent works is refused |
| `session/cancel` | Also stops a turn that a poke began, and a single sub-agent |
| `session/set_config_option` | `model` and `effort`, from the next request on |

Folder, title, model and effort are saved with the session. Of an MCP server only its name and its program or host are kept, so the client gives them again when it opens the session.

| End of a turn | Reply to the prompt |
|---|---|
| Done | `end_turn` |
| Stopped | `cancelled` |
| Too long, or too many tokens | `max_tokens` |
| Too many rounds, or too much time | `max_turn_requests` |
| Refused by the provider | `refusal` |
| Any other failure | An error with its text, and its code in `data.code` |

The reply comes after all updates of the turn. A slow client does not hold up the agent: pieces of text are joined, and if more than about 2 MB wait, the rest is read from the store.

- **Questions** come as a form, `elicitation/create`, with a second field `question_0_custom` for an own answer. The first client that answers counts. Declined means skipped, cancelled ends the turn. For a client without forms there is no tool for questions, so the agent asks in its text.
- **Sub-agents** are child sessions, `subagent_update`, if the client knows them. Otherwise the call that started one shows what it does.
- **Approvals** are never asked for.
- **Commands** of this crate: `/compact`, `/context`, `/poke 10m Look at the build`. An unknown `/word` goes to the model as text.

## A reply that broke off

ACP cannot take text back. When the model is asked again, the client gets a notice, or a piece of text if it knows no notices. Its `_meta` says what is void: `"io.twodb/void": { "messages": [..], "toolCalls": [..] }`. The next try has other ids. Whoever loads the session later sees only the good reply.

## Extensions

`initialize` names them in `_meta` of the capabilities. Their names begin with `_io.twodb/`.

| | |
|---|---|
| `poke`, request | `{ sessionId, action, .. }` with `add` (`prompt`, `when`, `times`), `list`, `cancel` and `now` (`id`), `pause` (`paused`). `when` as the tool `poke` takes it, e.g. `{ "after": "10m" }`, with `zone` beside it for `cron`. The reply has all `pokes` |
| `pokes`, to the client | `{ sessionId, pokes }`, when the list has changed |
| `turn`, to the client | `{ sessionId, state: "started" \| "ended", why, stopReason?, error? }`, for each turn that is not from a prompt of this client. `why`: `prompt` (of another client), `poke`, `resume`, `compact` |
| `wake`, request | `{ sessionId }`. Ends a sleep |
| `saved`, to the client | `{ sessionId, n }`, only if its capabilities say `"io.twodb/saved": true` in `_meta`: it was told everything up to this entry. For a client that keeps a log of its own, also of sub-agents. Then `session/resume` takes `"io.twodb/after": { "<session>": n }` in `_meta` and tells the rest first, and `io.twodb/turn` in its reply has `open`, `last` (the last entry), and how the last turn ended |
| `quota`, request | `{ sessionId }` or `{ model }`. What is left on the account of the model: `{ model, quota: { account, limits: [{ name, unit, used, limit, left, resets }], checked, problem } }`. `quota` is `null` if the provider does not tell it. With `model`, no session has to be open |
| `queue`, from the client | `{ sessionId, waiting }`: messages of the user wait on its side. They come before pokes |

In `_meta` of updates, all beginning with `io.twodb/`: `sleep` (`until`, `reason`), `poke`, `failed` (the code), `call` and `session` (which call belongs to which sub-agent), `answers`, `away`, `summary`, `note` (not a part of the conversation). A form that is answered with `"io.twodb/away": true` means that the user is away.

## Tests

`cargo test -p agent-acp`. A client of the same protocol crate and one that writes single lines talk to it over pipes in memory, with the model of `agent_core::testing`.
