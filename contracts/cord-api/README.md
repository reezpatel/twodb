# cord-api

What Cord offers: tables that apps keep offline, methods, events and jobs. Types only.

Chat for the members of a workspace: direct chats and groups, threads with one level, reactions, quoted replies, files and calls between two people. Only the members of a chat get its rows.

- **`number`** is the order of the messages in a chat, threads included. The server sets it, so a message that was not sent yet has none. It also says how far somebody has read.
- **A message is never deleted, only emptied**, so a thread or a quote never hangs on nothing.
- **People and agents** are both rows of `person`, and both can be members of a chat.
- Chats and messages get their id from the app, so sending twice makes one. A direct chat has the id `direct_chat(a, b)`.
- **What is new:** `cord.live` says which chat or message changed, and the app loads it. After `Missed` it loads everything again. A user who is not in a chat any more gets `Changed` for it as well, and then `cord.not_found`.

## Errors

| Code | When |
|---|---|
| `cord.not_found` | It does not exist, or the user may not know about it |
| `cord.invalid` | A value is wrong. The text says which |
| `cord.not_admin`, `cord.only_admins_write` | Only admins of the group can do it |
| `cord.not_yours` | It belongs to somebody else |
| `cord.direct` | A direct chat always has the same two people |
| `cord.one_level` | A thread cannot be in a thread |
| `cord.deleted` | The message was deleted |
| `cord.too_many` | Too much at once, or in one minute |
| `cord.server_only`, `cord.never` | An app changed what it cannot change |
| `cord.no_calls` | The server has no LiveKit |
| `cord.busy`, `cord.call_over` | Somebody is in another call, or the call is over |
