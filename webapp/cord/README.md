# cord

Cord as a website at `/cord` of a TwoDB server. It can be installed. The screens are in [cord-ui](../cord-ui/README.md), sign-in and workspace in [app-kit](../app-kit/README.md).

| Address | Screen |
|---|---|
| `/cord` | The chats |
| `/cord/chat/<id>`, `..?at=<message>` | A chat, at the first new message or at a certain one |
| `/cord/chat/<id>/thread/<message>`, `/cord/chat/<id>/info` | Beside the chat: a thread, or what is known about the chat |
| `/cord/threads`, `starred`, `calls`, `search?text=&chat=&by=` | Lists over all chats |
| `/cord/person/<id>`, `/cord/settings` | Somebody else, and the user |
| `/cord?workspace=<id>` | Opens a certain workspace. The hub links to it |

- **Nothing is stored in the browser**, only the id of the workspace that was open last. The service worker (`public/sw.js`) stores nothing either and does not touch what the page loads.
- **Without a network** it says so. What was sent meanwhile goes out by itself while the page stays open.
- Files need a storage whose bucket allows the website (CORS), as for [Engage](../engage/README.md#rules). Calls need a LiveKit server, see `TWODB_LIVEKIT_URL` in `.env.sample`; without one there are no buttons for them.

## Notifications

The settings have a switch for them as soon as the plugin has the capability `push`. The service worker expects this JSON:

| Field | |
|---|---|
| `title`, `body` | What is shown |
| `workspace`, `chat`, `thread`, `message` | What a click opens |
| `number` | Of the message. Once the user has read up to it, the notification goes away |
| `call`, `ringing: true` | Somebody calls: it stays until something is pressed. Pressing it opens Cord, which then rings |
| `silent: true` | Without a sound |
| `tag` | A newer one with the same tag takes its place. Without it: the call, the thread or the chat |
| `done: true` | Shows nothing, and takes those of this `chat`, `thread` or `call` away, up to `number` |

Browsers may take the permission away if `done` comes often, as nothing is shown then.

```sh
pnpm --filter cord build    # writes dist; a release build of twodb-server takes it into the program
```

The tests are in `crates/twodb-server/tests/cord.rs`: real browsers of two people with the real server, plugin, file storage and LiveKit.
