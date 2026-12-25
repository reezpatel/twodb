# cord

The Cord plugin on the server: chats, messages, notifications and calls. What it offers is in [cord-api](../../../contracts/cord-api/README.md), the rules and answers it shares with apps are in [cord-core](../core/README.md).

| File | Contains |
|---|---|
| `methods` | Answers the methods with `cord-core` |
| `store` | The tables of the server for `cord-core` |
| `follow` | What follows from a change, and who is told about it |
| `live` | `cord.live`: who is online, who is typing, who is looking at which chat |
| `push` | The jobs for notifications, and `Pusher`, which brings them to devices |
| `calls` | All states of a call |
| `rooms` | LiveKit, where calls happen |
| `forward` | Forwarding, with copies of the files |
| `upkeep` | What happens by itself |
| `tables` | What stays on the server |

## When something changes

All of it is saved together with the change, no matter whether a method or an app that was offline made it:

- **Number:** the next of its chat, set when it arrives here. `sent_at` stays what the device says, but is never later than now.
- **Notices** in groups: made, title, picture, added, removed, left, new admin, pinned.
- **Members:** everybody in a group adds others. Only admins remove people, make admins and change the group.
- **Admins:** if the last one leaves, whoever is there the longest becomes one. If nobody is left, the group is deleted.
- **Threads:** the author, whoever answers and whoever is mentioned follow it, until they switch it off. A new mention switches it on again.
- **Deleted messages** lose their text, files, reactions, stars and pin. If the last file of a message without text is deleted, the message is too.
- **Who leaves a chat** loses their settings, stars and positions there. Their devices take the chat away.
- **Receipts:** `read` of somebody who does not show it is 0 for everybody.

## Limits

60 messages and 300 reactions of a person in a minute. For edits made offline, the time of the device counts, so a day of messages can be sent at once. 100 members, 30 files of 100 MB each, 50 pins, 20 reactions of a person to a message. `<@all>` in a group with more than 20 members counts only from an admin.

## Live

Each app has `cord.live` open and says with `cord.live.looking` what is on its screen. Somebody is online while one of their apps is not `hidden`. Closing the last one counts after 5 seconds, so loading a page again is not leaving. All of this is in memory, so it needs one server process.

## Notifications

`cord_core::notify` decides who gets which text. The jobs `cord.notify` and `cord.ring` give the result to the `Pusher`. `Browsers`, the usual one, sends it to the closed website, whose service worker shows it. `use_pusher` sets another one, e.g. in tests.

- What waits for a device that is off is replaced by the next one of the same chat, thread or call. Messages wait 7 days, ringing 45 seconds.
- In quiet hours it is not urgent, so a phone does not wake up for it.
- **Phones without the website get nothing yet:** the app for Android needs Firebase.

## Calls

Between two people. LiveKit does sound and picture, with one room for each call. `configure` sets its address, key and secret. Without them `cord.start` says that there are no calls, and starting one gives `cord.no_calls`.

| State | When |
|---|---|
| `ringing` | For up to 45 seconds |
| `running` | Somebody took it. The other devices stop ringing |
| `ended` | Somebody hung up, or was away for 30 seconds |
| `declined` | The other person did not want it |
| `missed` | Nobody took it |
| `cancelled` | The caller gave up before |
| `busy` | The other person is in another call |
| `failed` | An app could not connect |

- If two people call each other at the same moment, it is one call.
- Every minute, LiveKit is asked who is there. If it does not answer, the call goes on, but not longer than a day.
- A device gets in with a ticket that is good for 2 minutes. Asking again with the same `device` gives a new one.
- When it is over, there is a line in the chat.

## What happens by itself

| Name | When | Does |
|---|---|---|
| `people` | Every hour, when somebody opens an app, and when a member comes or goes | Makes `person` the same as the members of the workspace. Who left is out of all chats; who comes back is in their direct chats again |
| `calls` | Every 5 minutes | Ends calls whose job was lost |
| `tidy` | Every night | Deletes files that did not arrive within 7 days, and what is left of deleted groups |
| `cord.clear` | After a group was deleted | Deletes its messages, 200 at a time |
| `cord.copy_file` | After forwarding | Copies a file. If the first one is gone by then, it is taken out |

## Files

Without a storage for files, everything else works. Files over 64 MB cannot be forwarded.

## Tests

`cargo test -p cord -p cord-core`. More rounds of random edits on three devices: `ROUNDS=300 cargo test -p cord random`. The times with 200,000 messages: `cargo test -p cord --test speed -- --nocapture`. With a real LiveKit: `LIVEKIT_ACCESS="http://127.0.0.1:7880 key secret" cargo test -p cord --test livekit`.
