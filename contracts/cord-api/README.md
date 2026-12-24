# cord-api

What Cord offers: tables that apps keep offline, methods, events and jobs. Types only.

Chat for the members of a workspace: direct chats and groups, threads with one level, reactions, quoted replies, files and calls between two people. Only the members of a chat get its rows.

- **`number`** is the order of the messages in a chat, threads included. The server sets it, so a message that was not sent yet has none. It also says how far somebody has read.
- **A message is never deleted, only emptied**, so a thread or a quote never hangs on nothing.
- **People and agents** are both rows of `person`, and both can be members of a chat.
- Chats and messages get their id from the app, so sending twice makes one. A direct chat has the id `direct_chat(a, b)`.
