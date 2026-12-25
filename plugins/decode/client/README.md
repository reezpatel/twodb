# decode-client

Decode in an app for Mac or Android, without a user interface. The screens are [decode-ui](../../../webapp/decode-ui/README.md); the app around both is `apps/decode`.

| | |
|---|---|
| `call_json` | A method for a screen. `decode.start`, files of skills and memories are read from the encrypted copy that [twodb-client](../../../crates/twodb-client/README.md) keeps, so they are there without a network. All changes go to the server, which checks them, and are in the copy when the call is over |
| `changes` | Says which part has changed: `shared`, `memory`, or `workspace` |
| `connect` | A worker of this user on another machine. The hub says who this is; the worker never sees the key of the app. See [worker-client](../../../crates/worker-client/README.md) |
| `Own` | The worker of this machine: connecting, and signing it in to the same workspace without a code to type |
| `service` | The same worker as a login item of a Mac |

- Before signing out of a workspace, call `forget_keys`.
- The first time, reading waits for the first sync. Without a network it fails with `server.unreachable`.

## The worker as a login item

- **The programs are copied** from the app into the data of the worker, each version into its own folder. The app can be moved, updated or deleted while they run.
- **`installed` says `Other`** after an update of the app. `start` then ends the old one with the work of its agents, so ask first if `Own::state` says that some are working. Terminals and jobs belong to [twodb-holder](../../../crates/twodb-holder/README.md) and go on.
- It is started through the login shell of the user, because the system would not tell it where `git` or `node` are.
- If it crashes, the system starts it again. What it says is in `log`, in its data.
