# membrain

A private assistant for each user. [What it offers](../../../contracts/membrain-api/README.md), [the rules](../core/README.md).

| File | |
|---|---|
| `agent` | What Nora and Niris are told, and what they can do. The loop itself is [twodb-agent](../../../crates/twodb-agent/README.md) |
| `changed` | What follows from a turn: a message, a question, the result of a Niri for Nora, notices |
| `messages` | The conversation with Nora: writing, quotes, images, buttons, thinking |
| `niris` | The workers: looking, answering, writing to them, the archive |
| `glance`, `press` | Surfaces, and what a control or a button does |
| `settings` | Model, machine, prompts, templates |
| `mcp` | Connections to MCP servers |
| `tools` | One file for each group of tools of the agents |

## Agents

- Nora and Niris run **here, in the server**, and ask models through TwoRouter. The machine of the user only runs commands, as jobs of Dispatch.
- There is one Nora for each user, and only she starts Niris. Any number of them works at the same time.
- Everything is saved before the next thing begins. After a restart an agent goes on there. A call without a result is not repeated: the model is told that it is unknown.
- The result of a Niri, a pressed control and the end of a background command are notes with an id. Each reaches the agent **once**, and wakes it if it is not working.

## Plugins as tools

- `search_tools`, `get_tool_info` and `call_tool` reach **all public methods of all plugins**, also of those that come later. A plugin does nothing for that except to describe its methods well.
- Never reachable: methods of Membrain and Dispatch, those with `tool = false`, `interactive_only` or `only`, internal ones and streams.
- Calls run as the user, in the spaces of the agent, and nobody confirms them. They are written down in `usage` and in the log of the workspace.

## Skills and MCP servers

- They are [kept by Decode](../../decode/server/README.md#for-the-agent-of-one-user), where the user finds them too. Skills that were here before are moved when the user opens Membrain or an agent starts.
- A change counts from the next turn on. One that is running keeps what it began with.
- Connections stay for 15 minutes, for each user. If a server does not work, it is tried again after 2 minutes, and the agent is told.
- Their calls are in the list of the user, like those of plugins. A Niri with a list of tools has only these, and no MCP servers.

## Surfaces

A control names an action. What this action runs was saved together with the surface, so an app can neither choose a method nor add to its input. Everything else goes to the agent as a message.

Without a file storage everything works except images.
