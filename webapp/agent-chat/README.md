# @twodb/agent-chat

The window for a chat with an agent: what it does, its questions, and where one writes to it. Used by Decode, and meant for other apps too: it knows only the [`ChatHost`](src/lib/host.ts).

```tsx
<Chat key={id} chat={info} host={host} actions={[{ name: "terminal", description: "Opens one", run }]} onChat={open} />
```

- In Decode, a worker is the host. For a chat in a plugin, see [`twodb-agent`](../../crates/twodb-agent), `pluginChat("money", id, calls)` makes one.
- `host` must stay the same object for the same chat. For another chat, give another `key`.
- `Steps` shows a part of a log, such as one turn, only to look at. `Ask` is the form for questions alone.
- `readOnly` is for sub-agents. `hasDraft()` says whether something was written and not sent.

| Folder | What |
|---|---|
| `src/lib` | Everything without React, with its tests: the log, `/` and `@`, questions, comparing files |
| `src/api` | Types of [worker-api](../../contracts/worker-api/README.md). Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

## Rules

- **The log has numbers.** After a lost connection it goes on after the last one. If one is missing, all of it is read again; what was seen stays until then.
- **Live text** is only shown early. The final one with the same id replaces it.
- **Text of an agent is never HTML.** Pictures in it are only links.
- **`@` becomes a link only if it was chosen** from the list. Otherwise it stays text.
- **A message keeps its id** until it was sent, so sending it again after an error does not send it twice.
- Each chat keeps what was written in it as long as the page is there.
- Everything on the screen comes from [`blocks`](../../blocks/README.md).

```sh
pnpm --filter @twodb/agent-chat check
pnpm --filter @twodb/agent-chat test
```
