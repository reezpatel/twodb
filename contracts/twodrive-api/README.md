# TwoDrive API

The typed JSON-RPC contract for the online TwoDrive server plugin. This crate contains only public DTOs and methods: tables and file bytes remain on the server. Every method operates in the current workspace without a selected space.

Ids are opaque ULIDs, timestamps are unix milliseconds and byte sizes are unsigned. Lists use opaque, stable keyset cursors and return at most 200 entries. An inaccessible private id is indistinguishable from a missing id.

Public-link tokens are returned once by `CreatePublicLink`. The server retains only a SHA-256 hash. Their URL is a bearer secret and must not be logged or sent to another origin. Mount methods return a typed unavailable error until the framework mount backend is available.
