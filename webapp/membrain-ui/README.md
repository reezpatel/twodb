# @twodb/membrain-ui

The screens of Membrain: Nora, Niris, Glance and the settings. They know only the [`Host`](src/host.ts), never the browser.

| Folder | What |
|---|---|
| `src/nora` | The messenger, writing, and "Show thinking" |
| `src/niris` | The workers. Their conversation is the window of [agent-chat](../agent-chat/README.md) |
| `src/glance` | Surfaces. `Drawn.tsx` draws the components of `membrain-core` with blocks |
| `src/settings` | Model, machine, prompts, templates, tools, usage. Skills and MCP servers are screens of `@twodb/decode-ui/own` |
| `src/lib` | Without React, with tests: the conversation, surfaces, mentions, streams |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **A message counts once**, however often it is sent. Without a network it waits, and the order stays.
- **A surface sends only the name of a control and its context.** Which method of a plugin runs, and with what, is kept on the server.
- **What was entered on a surface** stays on the screen until the server changes the same value.
- **Looks come from [blocks](../../blocks/README.md).** There are no styles here.
