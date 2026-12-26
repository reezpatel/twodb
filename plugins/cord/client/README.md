# cord-client

Cord in an app for Android, without a user interface. It answers the methods of [cord-api](../../../contracts/cord-api/README.md) from the encrypted copy that [twodb-client](../../../crates/twodb-client/README.md) keeps on the device, so nearly everything works without a network. The rules and answers are those of the server: both use [cord-core](../core/README.md).

```rust,no_run
use std::sync::Arc;
use cord_client::{Cord, settings};
use twodb_client::{Client, MemorySecrets, Settings};

# async fn example() -> twodb_contract::Result<()> {
let mine = Settings::new("/path/of/the/app", Arc::new(MemorySecrets::default()), "twodb-cord://signed-in");
let client = Client::open(settings(mine)).await?;
let cord = Cord::new(client.workspace(client.homes()[0].id).await?);
let found = cord.call_json("cord.search", serde_json::json!({ "text": "milk", "chat": null, "sender": null, "after": null, "count": 50 })).await?;
# Ok(()) }
```

`call_json` takes every method. Those that are not from Cord go to the server, except `kernel.members`. In Rust, each method has a function: `start`, `list_messages`, `send` and so on.

## Messages that were not sent yet

They have no `number`. They are at the end of the chat, in the order in which they were written, and also in the search, in threads and as the last message of a chat. The server gives them their number when they arrive, so one of somebody else can then be before them.

Whoever answers in a thread for the first time follows it from then on. The server does that, so the thread is in the list of threads once the answer was sent.

## Which methods work where

| Where | Methods |
|---|---|
| On the device, reading | `start`, `chat.get`, `chat.media`, `message.list`, `message.receipts`, `message.starred`, `search`, `thread.list`, `call.list` |
| On the device, sent later | `chat.direct`, `chat.group`, `chat.save`, `chat.add`, `chat.remove`, `chat.set_admin`, `chat.save_mine`, `message.send`, `message.edit`, `message.delete`, `message.react`, `message.star`, `message.pin`, `message.read`, `message.arrived`, `thread.follow`, `person.save`, `preference.save` |
| Only with a network, else `server.unreachable` | `chat.leave`, `chat.delete`, taking the rights of an admin from oneself, `message.forward` if a message has files, `message.uploaded`, `live`, calls |

- **What needs the server sends everything else first**, and what the server did is on the device when it returns.
- **Why leaving does:** the server gets what was deleted before the other edits, so it would refuse all messages that still wait.
- **Deleting a message that was not sent** removes it completely. If it already has replies or was quoted, everything is sent first.
- **Not following a thread any more** sends one's own answers in it first, as the server follows it when they arrive.
- `start` says that there are no calls, as only the server knows.

## What happens by itself

`Cord::new` starts it, and it only works after something has changed on the device. Nothing is asked in intervals.

| When | What |
|---|---|
| Messages of others have come | Says so in the receipt: two ticks for those who wrote them |
| A file was sent | `cord.message.uploaded`, so the others can open it. Remembered over a restart |
| A deleted message had been sent after all, and only the reply was lost | It is deleted for everybody |
| The user is not in the list of people yet | Asks the server for `cord.start` once |

**The sync does not ask every 10 seconds**, as `settings` turns that off. The app opens `cord.live` while it is on the screen, and calls `sync_now` when something has changed.

## Files

`send_with_files` takes a message and a file for each attachment. They are copied, encrypted, and sent once the server has the message. `open_file` opens one, and fetches it first if needed. `save_my_picture` and `save_group_picture` do the same for pictures. For screens there is `call_json_with_files`.

## Only for an app

These are not in the contract, as no server knows them.

| Method | Does |
|---|---|
| `cord.device.news` | The notifications that should be there now, by the rules of the server: muted chats, quiet hours, mentions, hidden previews. `fresh` says whether one may make a sound. `chat` and `thread` name what the user looks at |
| `cord.device.told` | `{"chats": {"<chat>": number}}`: shown up to here. It never goes back |
| `cord.device.drafts`, `cord.device.save_draft` | What was begun to write, by `chat` or `chat/thread`. Encrypted like the messages |

After signing in, all old messages count as told. `sync_for` is for work in the background with a time limit; it gives `false` if there is more to do.

## What the user may not do

It is refused at once, with the code and message of the server. If somebody else changed something meanwhile, the server can still refuse an edit. It is then undone, and `refused()` gives it with the reason and the text, so that it is not lost. It stays until `dismiss_refused`. What does not matter to anybody, such as a reaction to a message that was deleted meanwhile, is left out.

One thing the server does not say: a **change** of a row that the user may not see any more, such as the title of a group after being removed from it. It is undone without a message, as `db-sync` does not tell whether such a row exists. New rows, and so all new messages, are not affected.

## Tests

`cargo test -p cord-client`, against a real server in the same process. Those for files need `rustfs` in `PATH`, or its path in `RUSTFS`, and are skipped without it.

| | |
|---|---|
| `same` | Random edits on the web and on devices, then random questions to both. More: `ROUNDS=100`, another start: `SEED=7` |
| `offline` | Random edits without a network, alone and on three devices. `ROUNDS` and `SEED` too |
| `device` | Notifications and drafts |
| `files` | Files that wait, and are fetched |
| `bridge` | Cord through `twodb-mobile`, as Kotlin uses it |
| `rules` | One after the other: what waits, what is refused, and what somebody no longer sees after being removed |
| `kill` | A real app is killed while it writes and syncs |
| `speed` | 200,000 messages, with `-- --nocapture` for the times |

`play` is no test but a server to try the app with: `PLAY=/tmp/play cargo test -p cord-client --test app -- play --ignored --nocapture`.
