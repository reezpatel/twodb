# tacktick-client

Tacktick in an app for Mac or Android, without a user interface. It answers the methods of [tacktick-api](../../../contracts/tacktick-api/README.md) from the encrypted copy that [twodb-client](../../../crates/twodb-client/README.md) keeps on the device, so nearly everything works without a network. The rules and answers are those of the server: both use [tacktick-core](../core/README.md).

```rust,no_run
use std::sync::Arc;
use tacktick_client::{Tacktick, settings};
use twodb_client::{Client, MemorySecrets, Settings};

# async fn example() -> twodb_contract::Result<()> {
let mine = Settings::new("/path/of/the/app", Arc::new(MemorySecrets::default()), "twodb://signed-in");
let client = Client::open(settings(mine)).await?;
let tacktick = Tacktick::new(client.workspace(client.homes()[0].id).await?);
let page = tacktick.call_json("tacktick.ticket.smart", serde_json::json!({ "list": "today", "today": "2026-12-31", "count": 50 })).await?;
# Ok(()) }
```

`call_json` takes every method, in the selected spaces; `call_json_in` in others. Methods that are not from Tacktick go to the server, except `kernel.members`, which is answered here. In Rust, each method has a function: `start`, `list_tickets`, `quick_add` and so on.

## Which methods work where

Reading, all from the device:

| Method | |
|---|---|
| `start`, `ticket.list` with its search, `ticket.smart`, `ticket.between`, `habit.list`, `notice.list` | |
| `ticket.get` | An older name of a ticket is known from its activity of the last 90 days. Otherwise the server is asked |
| `ticket.history` | Activity of more than 90 days ago comes from the server. Without a network it is left out |

Changing, on the device in one transaction, and sent later:

| Method | What the server adds when it arrives |
|---|---|
| `ticket.create`, `ticket.quick` | The number, such as TT-42, and activity. Until then, `name` is null and the id works everywhere. Whoever is assigned or mentioned gets a notice |
| `ticket.change`, `ticket.place` | Activity, notices, `closed_at`, and the next one of a repeating ticket. A closed ticket is in the closed list at once |
| `ticket.comment` | Notices |
| `ticket.delete`, `ticket.link`, `ticket.save_item`, `ticket.save_url`, `ticket.attach` for a name or for removing | Activity |
| `board.create` | Another short name, if somebody took it meanwhile |
| `ticket.watch`, `ticket.delete_comment`, `board.move`, `board.save_part`, `habit.save`, `habit.delete`, `habit.check`, `notice.seen`, `preference.save` | Nothing |
| `board.save` | Nothing. Archiving needs the network if something on the board was not sent yet |
| `board.delete`, `board.delete_part` | Clears the tickets. Needs the network if an unsent edit is about it |

Only with a network, else `server.unreachable`:

| Method | Why |
|---|---|
| `ticket.to_board` | The ticket gets a new number |
| `board.delete_part` with `instead` | The server gets what was deleted before the tickets that were changed |
| `ticket.attach` for a new file | It asks the server for a link to upload. `add_file` works without a network |

- What needs the server sends everything else first, and what the server did is on the device when it returns.
- "Needs the network if": the server applies what was deleted before the other edits of a device, so an older edit would be lost. Everything is then sent first. Without a network it gives `tacktick.send_first` or `server.unreachable`, and changes nothing.

## What the user may not do

It is refused at once, with the code, message and possible values of the server. If somebody else changed something meanwhile, the server can still refuse an edit. It is then undone, and `refused()` gives it with the reason, the name of the ticket and the row as it was, so that a text is not lost. It stays until `dismiss_refused`.

## Files and reminders

- `add_file` copies a file, encrypted, and adds it to a ticket. It is sent once the server has the ticket; `workspace().uploads()` shows what is waiting. `open_file` opens one, and fetches it first if needed.
- `reminders` gives the next ones after a moment: tickets with a time that are due, habits that are not done, and what is due in the morning at the time in the settings. The app sets them, and asks again after every change and when the last one has come. It looks 60 days ahead for habits and the morning.
- The reminder for the morning has the id of the notice that the server makes, so that the app shows only one of them.

## Not there yet

- Windows, notifications and everything else that needs the system. That is up to the app.
- Screens do not learn by themselves what changed: use `workspace().watch`.

## Tests

`cargo test -p tacktick-client`, against a real server in the same process. Those for files need `rustfs` in `PATH`, or its path in `RUSTFS`, and are skipped without it.

| | |
|---|---|
| `same` | Random edits on the web and on devices, then random questions to both. More: `ROUNDS=100`, another start: `SEED=7` |
| `offline` | Random edits without a network, alone and on three devices. `ROUNDS` and `SEED` too |
| `kill` | A real app is killed while it edits and syncs |
| `speed` | 20,000 tickets, with `-- --nocapture` for the times |
