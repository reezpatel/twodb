# Inkeep (plugin)

Pinterest-style pin boards + bookmark manager: save links (metadata fetched and stored server-side), tag, and two-way browser bookmark sync

A TwoDB console plugin. See `plugin.json` for the RPC surface and `AGENTS.md` (if present) for development notes.

## Browser extension

The first-party Chrome/Chromium client lives in [`extension/`](../extension/README.md). Install Inkeep, then connect from the extension popup using Console sign-in or an Inkeep-scoped API key. No extension ID or redirect registration is required.

Deleted bookmarks and folders are managed in **Inkeep → Deleted**. Restoring revives their original parent where possible; permanent purge requires confirmation and is irreversible.
