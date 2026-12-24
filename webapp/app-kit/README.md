# @twodb/app-kit

What the apps with a website of their own share: Engage, Tacktick, and whatever follows. It knows nothing about mail or tickets.

| Import | What |
|---|---|
| `@twodb/app-kit/lib` | Without React: the `Host` between screens and program, `HostError`, new ids, days and time zones |
| `@twodb/app-kit` | For the screens: `hooksFor` (reading and changing), messages with "Undo", shortcuts, `AskDialog`, `TextDialog`, `FilePreview` |
| `@twodb/app-kit/web` | For a website: `startWebsite` with sign-in, workspace and spaces, and `webHost` |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **Screens** know only `Host` and the methods of their contract, never the browser, so an app for Mac or Android can use them.
- **`AskDialog`:** `leave` runs before anything is read again. Use it to go away from a page about what was just deleted. `onDone` runs after.
- **In the browser** only the ids of the workspace and spaces that were open last are kept.
- If the session ends, it goes to the sign-in page and comes back. If something is not saved yet, it asks first.

For another website, also see `crates/twodb-server/src/sites.rs`.
