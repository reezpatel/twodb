# Membrain

Chat with **Zia**, the workspace's resident agent.

- One Zia session per space (agent type `zia` in Decode; a unique index enforces it).
- One primary Zia (model, runner, working directory, instruction) shared by every space, edited under **Settings**.
- Zia sees every Toolkit tool of the workspace (MCP servers, connectors, TwoDB apps), bypassing per-agent/space allow-lists. Toolkit grants this only to calls from the `decode` plugin.
- Membrain itself has no database: its RPCs (`zia.get`, `zia.send`, `zia.stop`, `settings.get`, `settings.set`, `options.get`) bridge to Decode (`zia.session.ensure`, `zia.config.*`, `sessions.*`).

Requires Decode and Toolkit at the same release. The chat polls Decode while a run is active (no live streaming yet).
