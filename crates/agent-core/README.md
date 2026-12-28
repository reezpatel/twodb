# agent-core

The loop of an AI agent: asks the model, runs tools, saves each step, repeats. It knows no program, no screen and no provider, and cannot reach the machine by itself.

```rust
use agent_core::{Agents, End, MemoryStore, Output, Settings, Tool, ToolCx, ToolInfo, testing::{Say, Script}};
use serde_json::{Value, json};
use std::sync::Arc;

struct Weather;
#[async_trait::async_trait]
impl Tool for Weather {
    fn info(&self) -> ToolInfo {
        let input = json!({ "type": "object", "properties": { "city": { "type": "string" } }, "required": ["city"] });
        ToolInfo { name: "weather".into(), description: "Tells the weather of a city.".into(), input }
    }
    fn reads_only(&self) -> bool {
        true
    }
    async fn run(&self, _: ToolCx, input: Value) -> Output {
        match input["city"].as_str() {
            Some(city) => Output::text(format!("Sunny in {city}.")),
            None => Output::failed("`city` is missing."),
        }
    }
}

# tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap().block_on(async {
// A model that follows a script. A real one: `OpenAi::new(address, key)`.
let model = Script::new([Say::nothing().call("c1", "weather", json!({ "city": "Pune" })), Say::text("It is sunny.")]);
let agents = Agents::builder(Arc::new(MemoryStore::new()), model).build();

let agent = agents.create("Weather", Settings::new("some-model", "You are helpful.").tool(Weather)).await?;
let turn = agent.prompt_text("How is the weather in Pune?").await?;
assert_eq!(turn.end().await?, Some(End::Done));
# Ok::<(), agent_core::Error>(())
# }).unwrap();
```

`Agents` is what the sessions of a program share, `Agent` is one session, `Turn` is one turn of it. A turn goes on when its `Turn` is dropped.

## Parts

Each can be replaced:

| Trait | Does | Built in |
|---|---|---|
| `Model` | Streams one reply | `OpenAi`: any address with this API; `testing::Script` |
| `Store` | Keeps the sessions | `SqliteStore`, `MemoryStore` |
| `Tool` | Something the model can do | Those below |
| `Ask` | Asks the user. Without it, there is no `ask_user` | |
| `Conditions` | Looks at commands and jobs for pokes. Without it, pokes only know times | |
| `Clock` | The time | `SystemClock`, `testing::ManualClock` |

`events` tells whoever shows a session what happens, `queue` says whether messages of the user wait, and `requests` gets each exact request with its reply and times.

## A turn

1. Shorten the conversation if there is too little room: first old results of tools are left out, then the model writes a summary. The store keeps everything.
2. Ask the model.
3. Save the reply, then run its tools and save each result. Without tools, the turn is over.

- Tools that are `reads_only` run at the same time, up to 8. All others run alone, in the order of the model. Questions and sleep come last.
- Network errors, full servers and broken replies are tried again, 8 times in all. What was shown of such a reply is void: `Event::Again`.
- What the model or a tool does wrong is told to the model. The same call with the same result is pointed out after 4 times and ends the turn after 8, also if up to 8 calls take turns. A circle with a `sleep` in it does not count.
- `Limits` for rounds, time and tokens are off unless set.

### How it ends

| `Turn::end` | Means |
|---|---|
| `Some(End::Done)` | The model has nothing more to do |
| `Some(End::Stopped)` | By `Agent::stop`, or by the user in a question |
| `Some(End::Failed { code, .. })` | `model.sign_in`, `model.refused`, `limit.rounds`, `loop.repeated`, .. |
| `None` | It is left open, for an answer that comes later or after `Agent::leave` |
| An error | Something could not be saved. Nothing ran after that, and the turn is left open |

## Nothing is lost or done twice

A session is a list of entries that only grows, and what comes next follows from it. `Session::about` has room for what the program around it keeps, e.g. the folder. Each step is saved before it is told and before the next one begins.

After a crash, open the session again with the same settings. `open_turn` tells what is open, and `resume` goes on:

| When it was stopped | Then |
|---|---|
| While the model wrote | It is asked again |
| Before a tool, or in one that is `reads_only` | The tool runs |
| In another tool | It does not run again. The model is told that the result is unknown |
| In a question | It is asked again, or `answer` gives the answer |
| In a sleep | It sleeps for the rest |

Only one program may work on a session at a time.

## Tools of the loop

| Tool | Does |
|---|---|
| `ask_user` | One to five questions |
| `update_plan` | Steps, for the user to see |
| `read_skill` | Loads instructions from `Settings::skills` |
| `compact` | Shortens the conversation |
| `sleep` | Waits up to an hour. `Agent::wake` ends it early, and the model does not notice |
| `poke`, `list_pokes`, `cancel_poke` | A prompt for later |
| `spawn_subagent`, `wait_subagent`, .. | Work for another agent |

`Settings::without` leaves some out.

## Pokes

A poke is a prompt that the agent gets later, once no turn is running and no message of the user waits: at once, after a time, at the times of a `cron` line, or when a job ends or a command succeeds.

```rust
# use agent_core::{Agents, MemoryStore, Settings, When, testing::Script};
# tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap().block_on(async {
# let agents = Agents::builder(std::sync::Arc::new(MemoryStore::new()), Script::new([])).build();
# let agent = agents.create("x", Settings::new("m", "")).await?;
agent.poke("Look at the build.", When::After { ms: 600_000 }, 1).await?;
let daily = When::Cron { cron: "0 9 * * *".into(), zone: "Asia/Kolkata".into() };
agent.poke("What is new?", daily, 5).await?;
assert_eq!(agent.pokes().await?.len(), 2);
# Ok::<(), agent_core::Error>(())
# }).unwrap();
```

- They only come while the session is open. `Agents::next_poke` tells when it has to be, without opening it.
- `stop` pauses them. The next message lets them go on.

## Sub-agents

Each is a session of its own below its parent, with at most the tools of the parent, and without `ask_user` and `poke`. Four work at the same time for one session, three levels deep. The parent gets the last message as the result of `wait_subagent`, or as a poke when nobody waits. Stopping the parent stops them; after a restart, unfinished ones are reported as stopped.

`Settings::agents` has special kinds, with their own instructions, model and fewer tools. `skills` takes the place of the skills of the parent, `without` takes tools away, and `own_skills` and `own_tools` are only for this kind.

## Tests

`testing::Script` is a model that follows a script and refuses requests that a provider would refuse. With `testing::ManualClock`, time only passes when the test says so.
