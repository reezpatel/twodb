# @twodb/app-kit

What the apps with a website of their own share: Engage, Tacktick, Cord, and whatever follows. It knows nothing about mail, tickets or chats.

| Import | What |
|---|---|
| `@twodb/app-kit/lib` | Without React: the `Host` between screens and program, `HostError`, new ids, days and time zones |
| `@twodb/app-kit` | For the screens: `hooksFor` (reading and changing), messages with "Undo", shortcuts, `AskDialog`, `TextDialog`, `FilePreview` |
| `@twodb/app-kit/web` | For a website: `startWebsite` with sign-in, workspace and spaces, and `webHost` |
| `@twodb/app-kit/hub` | For a plugin inside the hub: `hubPlugin` registers its screens with react-pluggable, `ContentProps` is what they are given |
| `@twodb/app-kit/native` | For an app with [twodb-app](../../crates/twodb-app/README.md): `startApp` with sign-in, workspaces, state of the sync and refused edits, and `nativeHost` |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **Screens** know only `Host` and the methods of their contract, never the browser, so an app for Mac or Android can use them.
- **`AskDialog`:** `leave` runs before anything is read again. Use it to go away from a page about what was just deleted. `onDone` runs after.
- **`Host.stream`** reads a method that gives one piece after another. A lost connection is the error `offline`; connecting again is up to the app.
- **`spaces: "one"`** in `startWebsite` is for an app that always works in exactly one space, such as Folio. Its addresses begin with the space, and before another one is shown, `save` is asked. `OneSpace` does this without a browser.
- **`spaces: false`** in `startWebsite` is for an app that does without spaces, such as Cord. `ended` is for calls outside of a query: it goes to the sign-in page if the session is over.
- **In the browser** only the ids of the workspace and spaces that were open last are kept.
- If the session ends, it goes to the sign-in page and comes back. If something is not saved yet, it asks first.

For another website, also see `crates/twodb-server/src/sites.rs`.
