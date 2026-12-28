# decode-api

What the plugin `decode` offers: what is the same on all machines of a workspace, for the coding agents. Types only.

| Table | Contains | Who sees it |
|---|---|---|
| `instruction` | The text added to every session, in one row | Workspace |
| `prompt` | Saved prompts, for `/name` | Workspace |
| `skill`, `skill_file` | Skills with their further files | Workspace |
| `mcp_server` | MCP servers, with the names of their secrets | Workspace |
| `subagent` | Agents that another one can start | Workspace |
| `agent` | Agents of other plugins. Only the plugin says which ones there are, with `decode.agents.set` | Workspace |
| `memory` | What agents remember, for all or for one project | Workspace |
| `session_memory` | What is only for one session | Its user |
| `worker` | The machines | Workspace |
| `folder` | Folders with sessions, each in one space | Its user |
| `preference` | Choices of one user | Its user |

A skill, an MCP server or a sub-agent has `scopes`: spaces, folders on one machine, agents of plugins, or sub-agents from the settings. **Without a list it is for all.** If everything in the list is gone, it counts nowhere. A workspace is trusted, so scopes keep things tidy and protect nothing.

Chats are not here. They stay on the machine of the worker.

`worker_limits` says what the key of a worker may do. Agents can reach that key, so it changes only memory and folders. All methods that change something shared are for people only.
