# agent-api

The methods of a chat with an agent, as a part of the contract of any plugin. The other half is [`twodb-agent`](../../crates/twodb-agent), the window is [`webapp/agent-chat`](../../webapp/agent-chat).

In the crate with the contract, `chat_contract!` takes the place of `contract!`:

```rust
use twodb_contract::prelude::*;

agent_api::chat_contract!("money", methods = [CountMoney]);

#[method("money.count", public)]
pub struct CountMoney {}
impl Returns for CountMoney { type Output = i64; type Error = Error; }

assert_eq!(<PromptChat as twodb_contract::Request>::NAME, "money.chat.prompt");
```

| Method | Does |
|---|---|
| `.chat.list`, `.chat.watch` | The chats of this user, the last used first. `watch` gives them all again after each change |
| `.chat.create`, `.chat.rename`, `.chat.delete` | |
| `.chat.open` | The log after a number, then what comes |
| `.chat.prompt` | A message. If the agent works, it waits. Sent twice with the same `id`, it counts once |
| `.chat.answer` | Answers a question |
| `.chat.stop`, `.chat.send_now`, `.chat.change_queue`, `.chat.seen` | |
| `.chat.commands`, `.chat.find` | For `/` and `@` |

Errors: `chat.missing`, `chat.question_over`, `chat.wrong`. The log is that of [`worker-api`](../worker-api), so the same window shows both.
