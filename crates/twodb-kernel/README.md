# twodb-kernel

Runs the plugins and passes calls between them. Only the programs that host plugins use it: the server and the desktop app. Plugins use [twodb-sdk](../twodb-sdk/README.md).

```rust,ignore
let kernel = Kernel::server().plugin::<Example>().plugin::<Second>().start()?;
```

`Kernel::desktop()` accepts only plugins that list the desktop in `hosts`; the wrong one does not compile. The order of the plugins does not matter.

## At start

The kernel refuses to start, and lists everything that is wrong, if

- a required plugin is missing or its contract has the wrong version,
- a method of a contract is not registered, or is registered twice,
- a plugin was added twice.

## Ways in

| Way | For | Reaches | User |
|---|---|---|---|
| `call_from_outside` | Apps, scripts, API keys | Public methods | Always |
| `cx.call` in a plugin | Other plugins | All methods of plugins in `requires` | That of the caller |
| `call_inside` | The server's own work | All methods | Optional |

**The program must check the sign-in before `call_from_outside`.** The kernel trusts the user, workspace and spaces it is given.

## What each call gets

- **Internal methods look missing** from outside. The answer is the same as for a name that does not exist.
- **Spaces are checked** before the method runs: `scope.space_required`, `scope.single_space_only`.
- **Without a user**, only methods marked `allow_system` run. All others give `user_required`.
- **A crash stays in its call.** The caller gets `internal`; the reason goes to the log only.
- **Time limit:** 60 seconds for a call from outside with everything it calls, or as set with `time_limit`. If the caller goes away, the work stops.
- **Circles end** after 32 calls inside each other.

## Tests

`tests/common` has two made-up plugins. `tests/wrong` has code that must not compile, with the message expected from the compiler. After changing a message on purpose:

```sh
TRYBUILD=overwrite cargo test -p twodb-kernel --test wrong
```
