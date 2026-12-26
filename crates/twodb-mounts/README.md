# twodb-mounts

Linux phase-0 primitives for TwoDrive host mounts and browser transfer tickets.

This crate deliberately has no dependency on the SDK, HTTP server, database, or TwoDrive plugin.
It is an isolated security building block; `INTEGRATION.md` specifies the adapter and the minimal
framework extensions that must call it.

- Configured allowed roots reject `/` and pin open directories. Approved descendants are derived by
  no-follow descriptor traversal. All child operations use `openat`-style no-follow components.
- Reads are regular-file only and stream with backpressure, fingerprints, and one HTTP byte range.
- Uploads are exact-size, owned same-directory temp files with atomic conflict/replace publication.
- Rename/delete use directory handles and narrow entry operations. There is no broad `rm -rf`.
- Scans are iterative and bounded; unsupported host entries are reported rather than followed.
- Tickets are random 256-bit secrets, stored as SHA-256 hashes, bound to action/workspace/actor/
  node/bytes/range/expiry and compared in constant time. Database state still owns single-use and
  revocation semantics.

The Linux backend is the only implemented target. Other platforms fail at compile time rather than
silently falling back to path-based traversal. See `INTEGRATION.md` for platform/race caveats and
exact TwoDrive APIs.
