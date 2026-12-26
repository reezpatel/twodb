# engage-client

Engage in an app for Mac or Android, without a user interface. It answers the methods of [engage-api](../../../contracts/engage-api/README.md) from the encrypted copy that [twodb-client](../../../crates/twodb-client/README.md) keeps on the device, so nearly everything works without a network. The rules and answers are those of the server: both use `rules` of [engage-core](../core/README.md).

```rust,no_run
use engage_client::{Engage, settings};
use std::sync::Arc;
use twodb_client::{Client, MemorySecrets, Settings};

# async fn example() -> twodb_contract::Result<()> {
let mine = Settings::new("/path/of/the/app", Arc::new(MemorySecrets::default()), "twodb://signed-in");
let client = Client::open(settings(mine)).await?;
let engage = Engage::new(client.workspace(client.homes()[0].id).await?);
let inbox = engage.call_json("engage.thread.list", serde_json::json!({ "view": "inbox", "count": 50 })).await?;
# Ok(()) }
```

`call_json` takes every method, in the selected spaces; `call_json_in` in others. Methods that are not from Engage go to the server, except `kernel.members`, which is answered here. In Rust, each method has a function: `start`, `list_threads`, `save_draft` and so on.

## What works without a network

All lists, search, writing, sending (it waits), and changing mail, events, contacts, SMS and settings. These need the server, and give `server.unreachable` without it:

| | Why |
|---|---|
| Accounts: refresh, remove, switching calendars or contacts on or off | The provider is asked |
| `message.unsubscribe`, `rule.run`, `mail.send`, `calendar.add_link`, `event.answer`, `contact.merge` | Only the server can do it |
| Events with guests, if they are told | The server writes the mails |
| Another time for a series, or ending it, if later days of it were changed | The server makes those days again |
| Undoing or deleting a mail that the server has and is about to send | It may be sending it right now |

What needs the server sends everything else first, and what the server did is on the device when it returns.

**Sometimes older edits have to go first.** The server gets what was deleted before all other edits, and what it does itself beats older ones. So a few edits cannot wait together, e.g. moving a label and then deleting it. The method then syncs and goes on by itself. Without a network it gives `server.unreachable` or `engage.send_first`, and changes nothing.

## What the user may not do

It is refused at once, with the code and message of the server. If somebody else changed something meanwhile, the server can still refuse an edit. It is then undone, and `refused()` gives it with the reason, its name and the row as it was, so that a text is not lost. It stays until `dismiss_refused`.

## SMS, on the phone with the SIM

1. `sms_after_start` once when the app starts, before anything is sent. What was being sent when the app ended is `unsure` from then on, and only the user decides whether to try again.
2. `save_sms_line` for each SIM, also from time to time with a new `seen_at`.
3. `take_sms` for the messages in the store of the phone: some hundred at a time, the newest first, and new ones as they come. Taking one twice does nothing. `add_sms_file` for the pictures of an MMS.
4. `take_sms_to_send` after a sync that brought something. Send each message it gives **at once**, and never one that it did not give. For one written on this phone, `send_sms_here` does the same without a network.
5. `report_sms` with what became of it. Write a sent message into the store of the phone with its `at`, so that `take_sms` knows it.

A message is noted on the phone before it is handed over, so the app can be killed at any moment and nothing is sent twice. What waited for a day is not sent any more.

## Contacts of TwoDB in the phone

Keep the `mark` with each contact in the phone. First `take_contact` and `contact_deleted_in_phone` for what the user changed there, then `contact_changes` with all marks: it gives what to write and what to delete. If both sides changed the same field, the later one wins; numbers and addresses of both stay. Contacts of an account are left out, as that account brings them.

## Files and reminders

- `add_draft_file`, `set_photo` and `add_sms_file` copy a file, encrypted. It is sent once the server has its row; `workspace().uploads()` shows what waits. The `open_` functions fetch a file first if it is not here.
- `reminders` gives the next ones after a moment, up to 60 days ahead. The app sets them in the system, and asks again after every change and when the last one has come.

## Known limits

- If one mail of several comes back from the trash, its conversation comes back with the next sync.
- If all mails of a conversation were in the trash, and offline one comes back and the conversation is then moved, all of them come back.
- Screens do not learn by themselves what changed: use `workspace().watch`.
- Notifications, the default SMS app and the contacts of the system are up to the app.

## Tests

`cargo test -p engage-client`, against a real server in the same process. `files` needs `rustfs` in `PATH`, or its path in `RUSTFS`, and is skipped without it.

| | |
|---|---|
| `same` | Random edits, then random questions to the server and the device. More: `ROUNDS=100`, another start: `SEED=7` |
| `offline` | Random edits without a network, alone, with syncs that fail, and on three devices. `ROUNDS` and `SEED` too |
| `rules` | Edits that cannot wait together |
| `sms`, `phone_contacts`, `reminders`, `files` | What the phone needs |
| `kill` | A real app is killed while it edits, syncs and sends |
| `speed` | 200,000 mails, with `-- --nocapture` for the times |
