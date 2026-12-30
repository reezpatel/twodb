# twodb-agent

A chat with an agent for any plugin on the server. It is the loop of [`agent-core`](../agent-core) with the tables, methods and work of the plugin itself. The methods are in [`agent-api`](../../contracts/agent-api), the window in [`webapp/agent-chat`](../../webapp/agent-chat).

```rust
# mod money_api {
#     use twodb_contract::prelude::*;
// In the contract. It takes the place of `contract!`:
agent_api::chat_contract!("money", methods = []);
# }
use twodb_agent::{ChatAgent, Settings, look};
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Money, inline = r#"
    id = "money"
    version = "0.1.0"
    requires = ["tworouter-api@^0.1"]
    capabilities = ["db", "queue"]
    scope.spaces = "none"
"#);

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct Month {
    /// Like 2026-05.
    month: String,
}
impl ChatAgent for Money {
    async fn settings(cx: Cx<Self>, _: Id<twodb_agent::Chat>) -> Result<Settings> {
        Ok(Settings::new("claude/claude-sonnet-5", "You answer questions about the money of this household.")
            .tool(look(&cx, "spent", "What was spent in a month.", async |cx: Cx<Money>, q: Month| Ok(format!("{}: 40 euros for {}", q.month, cx.user()?)))))
    }
}
impl Plugin for Money {
    fn register(r: &mut Registrar<Self>) {
        twodb_agent::register(r);
    }
}
```

- **A tool has the rights of the user who chats:** it gets their `cx`. `look` is for tools that only read, `act` for those that change something. An existing method becomes a tool with one line.
- **Nobody confirms anything.** What the agent must not do must not be a tool. If a step should be confirmed, say in the instructions to use `ask_user`.
- **There are no tools for files or programs,** and there must never be: every member would have them on the server. `tests/safety.rs` of `twodb-server` looks after that.
- **The model** is one of TwoRouter, `<connection>/<model>`. Its report shows the plugin and the user.
- `settings` gets the chat, so each can have other tools and another model.
- `commands` are saved prompts for `/`, `find` gives things of the plugin for `@`.
- `aside` tells the model something with each message that is not shown, e.g. the time.
- `remember` adds the memory that the agents of Decode have. All members can read it.
- `ask_user`, a plan, skills and shortening are there. Sleep, pokes and sub-agents are not.

## How it works

| Part | |
|---|---|
| `methods.rs` | What an app calls. They only leave in the row of the chat what they want, and start the job |
| `run.rs` | The job. **Only it changes the conversation**, and only one works on a chat |
| `store.rs` | Saves each step of `agent-core` together with the row of the chat, in one transaction |
| `fold.rs` | Makes the log for the screen from the conversation. Same entries, same numbers, so it is not saved |
| `live.rs` | The text that is being written, only in memory |

- **It goes on when the window is closed.** An app that comes back asks for everything after the last number that it has.
- **At a question the job ends.** The answer starts another one, so nothing runs while it waits, for days if need be.
- **After 20 minutes** the turn is left open between two steps, and another job goes on. After 100 rounds it ends.
- **If the server stops,** the next job goes on from the last saved step. A tool of `act` that was running is not run again; the model is told that its result is not known.
- **Any number of agents works at the same time.** Their job has `agent`, so it takes no place from other jobs.
- Only what follows the last summary is read to go on, so a conversation can be very long.
- A chat is seen only by its owner. It is not synced to apps.

## Without the methods for apps

A plugin that decides itself which chats there are has its own methods and job, and calls `create_chat`, `prompt`, `open`, `stop` and the others from [`chats.rs`](src/chats.rs):

```rust,ignore
#[job("example.run", agent, retry = 5, minutes = 30)]
pub struct RunAgent { pub chat: Id<Chat> }
agent_api::runs_agents!(RunAgent);
// in the plugin: twodb_agent::register_agents(r);
```

- **A chat that several users share:** `agent_api::runs_agents!(RunAgent, shared = true)`. Then nobody is kept out by the table, so every method of the
  plugin must check who may use the chat. The tools have the rights of whoever started the job.
- `note_in` tells an agent something that no user wrote, e.g. that other work is over. It starts a turn.
- `ChatAgent::changed` runs in each transaction that changes a chat, so tables of the plugin that follow from it are never behind.

## Tests

`tests/killed.rs` kills the server before and after each change that a job makes, and starts it again. `tests/chat.rs` has a small plugin with the real TwoRouter and a provider that is made up. `tests/window.rs` runs the code of the window with a real server; it needs Node 22.18 or later.
