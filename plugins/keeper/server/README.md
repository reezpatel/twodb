# Keeper hub plugin

Checked synced tables and online methods for private bookmarks and shared pin boards.
Canonical link metadata/assets, import/export output, idempotent browser batches and
remote change cursors are server-only. Outgoing HTTP goes through `twodb-http`, which
checks redirects and DNS results against private/server-local addresses.
