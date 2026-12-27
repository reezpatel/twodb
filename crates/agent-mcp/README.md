# agent-mcp

Tools of MCP servers, for [`agent-core`](../agent-core/README.md). Used by `decode-acp` on a machine, and by the agent step of Kinetic on the server.

- **`Servers::start`** starts all servers at the same time. What does not work comes back with its reason; whether that is a note or an error is for the caller.
- **Servers with an address** get a client from the caller, which decides where it may connect to.
- **Programs** are not started here: the caller gives a `Program`. So the server of the hub has no code that could start one.
- The keys of a server are cut out of its errors, which go to the model, the user and the log. Its results stay as they are; `hide` is there for callers whose log others can read.
- A server that ended is started again at the next call.
