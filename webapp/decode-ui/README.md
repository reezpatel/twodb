# @twodb/decode-ui

All screens of Decode: sessions on all workers, and what the workspace shares. They know neither the browser nor Tauri: everything comes through the `DecodeHost` in [`src/host.ts`](src/host.ts). The chat itself is [agent-chat](../agent-chat/README.md).

```tsx
<Decode key={workspace} host={host} me={me} spaces={spaces} above={menu} />
```

On the web, `@twodb/decode-ui/hub` is a plugin of the [hub](../twodb-hub/README.md), at `/w/<workspace>/decode`. The [app](../../apps/decode/README.md) uses the same screens.

| Folder | What |
|---|---|
| `src/hub` | The plugin of the hub, and its `DecodeHost` |
| `src/lib` | Without React, with tests: the connection to a worker, its sessions, the order of the list |
| `src/session` | A session, and the parts beside it: changes, terminal and jobs, editor, pokes, checkpoints, notes, inspector |
| `src/own.tsx` | Skills and MCP servers of an agent that belongs to one user. Exported as `@twodb/decode-ui/own`, also for Membrain |
| `src/settings` | Workers, folders, instructions, prompts, skills, MCP servers, sub-agents, memory, away mode |
| `src/parts` | Reading and changing |
| `src/api` | Types of [decode-api](../../contracts/decode-api/README.md). Generated: `UPDATE=1 cargo test -p twodb-server --test types` |
| `test` | The screens in a real browser, with a made-up worker |

## How it works

- **The list** has a group for each folder. A marker tells what is going on: nothing for what was seen, green for done but not seen, red for failed or stopped, yellow for asking the model again. A closed folder shows the most urgent one.
- **A session starts with its task**, on the first page. What was typed stays until it is sent.
- **The tools of a session** are at the right and can be hidden; on a phone they are above the chat. Its plan is in a drawer; the chat only says that it was changed.
- **One connection to each worker**, which comes back by itself. Without it, its sessions stay in the list as they were seen last, and nothing can be sent.
- **Without the hub** (`host.hub` is missing) the workers in `host.own` still work; shared settings are not shown.
- **Without commands** on a worker, its terminal, jobs and commits are not offered.
- **The user is told** when a session waits, is done or has failed, but not about the one that is open in front.
- A folder in a space that is not selected is hidden, with its sessions.
- Notes are saved while typing. If another device changed them, nothing is overwritten without asking.

```sh
pnpm --filter @twodb/decode-ui check
pnpm --filter @twodb/decode-ui test
CHROMIUM=chromium pnpm --filter @twodb/decode-ui screens   # wide, as a phone, and dark
```

`WIDTH=390` runs only the phone, `PICTURES=<folder>` keeps pictures, `STAY=1` leaves the page open and shows its address.
