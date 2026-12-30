# Unpack client

The offline-first Rust backend used by Unpack's React/Tauri app. `settings` registers all synced
inventory tables with `twodb-client`; `Unpack` answers the same typed methods and JSON calls locally,
including labels, activity, CSV import/export and file-backed photos. Kernel calls and synchronized
file storage are supplied by `twodb-app`/`twodb-client`, not a second Android persistence layer.
