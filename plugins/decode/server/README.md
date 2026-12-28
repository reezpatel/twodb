# decode

The plugin on the server for Decode, our coding agent. It keeps what is the same on all machines: instructions, prompts, skills, MCP servers, sub-agents and memory, and the list of workers with their folders. No agent runs here, and no chat is stored here.

What can be asked is in [decode-api](../../../contracts/decode-api/README.md), and what the rows may look like in [decode-core](../core/README.md).

## Who may do what

| | Person, in an app or the browser | Worker, with its own key |
|---|---|---|
| Instructions, prompts, skills, MCP servers, sub-agents | Reads and changes. Shared by all members | Reads |
| Memory | Reads and changes | Reads and changes |
| Memory of a session, folders | Only their own | Only those of its user, and folders only on this machine |
| Secrets of MCP servers | Sets them, never sees them again | Reads them, to start the server |
| Workers | Renames and removes their own | Changes its own entry |

- **All members are trusted.** An MCP server with a command starts that program on the machines of everybody in the workspace. Each change of the shared settings is in the log with its user.
- **Agents can reach the key of their worker.** So it is one with limits, `decode_api::worker_limits()`, and is no person for the methods. Otherwise an agent on one machine could start programs on all others.
- Memory is read by all members and their agents. It is not for passwords.

## Where something counts

- A skill, an MCP server or a sub-agent is for all, or for some [scopes](../../../contracts/decode-api/README.md). A folder is the real one on one machine, not others with its name, and gives nothing to the folders inside it.
- **Two with the same name for the same scope are refused.** With different scopes it is allowed, and the nearest counts.
- What is only for a deleted folder, agent or sub-agent stays in the list, and counts nowhere.
- Only the owner sees which folder it is. Others keep it in the list when they save.
- A plugin calls `decode.agents.set` with all agents it has, for example [Kinetic](../../kinetic/server/README.md) with its workflows. Those that are missing leave the list.

## For the agent of one user

Nora in Membrain belongs to one user, and so do her skills, MCP servers and their secrets. They are in `own`, a table that is **never synced**: no other member, worker or agent gets them.

- `decode.own.list`, `save`, `delete` and `set_secret` are for the user in an app or the browser. API keys and agents are refused.
- `decode.own.for_agent` is for the plugin: everything that is theirs, and what is shared for all or for **any** space, whichever is selected. If two spaces have the same name, both come, as `deploy-work` and `deploy-home`. What is theirs wins.
- Only MCP servers with an address, as there is no machine. Files of shared skills only if they are texts.
- A user can switch off single shared things for it (`decode.own.use_shared`). Nobody else notices.

## Workers

1. A worker signs in with a code that its user confirms, and gets its limited key.
2. `decode.worker.register` adds it to the list. From then on, only this key can change the entry. If it has to sign in again, it gets a new key and takes a new id.
3. An app asks for a ticket (`decode.ticket.create`) and gives it to the worker, which checks it with `decode.ticket.check`. A ticket is for one worker and its owner, works once, and only for a minute. So a worker never sees the key of an app.

`decode.worker.remove` takes it from the list and gives it no more tickets, and it cannot come back with the same key. The key itself is ended where all devices are removed, in the hub.

4. `decode.worker.notify`: a session needs the owner. They are told in each browser where they switched that on, also when Decode is closed. A notification has the title of the session and "Has a question", "Is done" or "Failed", nothing of the chat.

## Memory

The id of a memory comes from its owner and title. If two machines **add** the same title while offline, the first that arrives stays and the other text is lost. If both **change** an entry, the later change counts. To rename one, it is deleted and added again.

## When something goes

| | |
|---|---|
| A space | Its folders leave the list. Files and chats stay on the machine |
| A member | With their workers, folders, choices, the memory of their sessions, and what was only theirs. What they shared stays |
| An MCP server | With its secrets |

## Tests

`cargo test -p decode`
