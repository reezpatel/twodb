# @twodb/cord-ui

All screens of Cord: chats, threads, calls, settings. What the browser can do besides showing pages comes through the `Host` in [`src/host.ts`](src/host.ts).

```tsx
<QueryClientProvider client={client}>
  <BrowserRouter basename="/cord">
    <Cord key={workspace} host={host} me={me} above={workspaces} links={[]} ended={ended} />
  </BrowserRouter>
</QueryClientProvider>
```

- `host` has to stay the same object while the workspace is the same. For another one, give another `key`.
- `hasUnsaved()` says whether something was written or is being sent that is only on this page.

| Folder | What |
|---|---|
| `src/lib` | `store.ts` knows the chats, the messages that are shown and what is being sent. Without React, with its tests and a small made-up server (`fake.ts`) |
| `src/chats`, `chat` | The list; messages, writing, dialogs, pictures |
| `src/call` | Calls over LiveKit (`call.ts`, without React) and their window |
| `src/pages`, `parts` | The other screens; what several use |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

## How it stays up to date

- **`cord.live` only says what changed.** The store then reads the chat and the shown messages again, so an old and a new state are never mixed.
- **The connection:** the server says something at least every 30 seconds. After 45 seconds of silence, or if sending fails, a new one is made, and everything that is shown is read again.
- **A hidden page** (another tab in front) keeps it, so calls ring and the title shows what is new. It says that it is hidden, so the user does not count as online. A page that was left closes it: browsers allow only a few connections to one server.
- **Sending:** a message has its id from the beginning, so trying again never sends it twice. In one chat they go out in order. One that the server refuses stays, with the reason.
- **Long chats:** at most 300 messages are kept, and more are loaded near the edges.

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- Changes are shown at once and taken back if the server refuses.
- What others wrote is never HTML: `Markdown` with `dialect="chat"` draws a few marks and only safe links.
- An archived chat stays in the archive when somebody writes.

```sh
pnpm --filter @twodb/cord-ui check
pnpm --filter @twodb/cord-ui test
```
