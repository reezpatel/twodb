# tacktick

Tacktick as a website at `/tacktick` of a TwoDB server. The screens are in [tacktick-ui](../tacktick-ui/README.md), sign-in and workspace in [app-kit](../app-kit/README.md).

| Address | Screen |
|---|---|
| `/tacktick/today`, `tomorrow`, `week`, `month`, `open`, `mine`, `closed` | Lists over all boards of the selected spaces |
| `/tacktick/board/<short name>/<list, columns, calendar, timeline>` | A board. Filters, order and groups are in the address |
| `/tacktick/TT-42`, `..?ticket=TT-42` | A ticket alone, or beside any list |
| `/tacktick/calendar`, `habits/<id>`, `notices`, `search?text=`, `boards` | The others |
| `/tacktick/board/<short name>/settings/..`, `/tacktick/settings` | Settings of a board, and of the user |
| `/tacktick?workspace=<id>` | Opens a certain workspace. The hub links to it |

- **Nothing of a ticket is stored in the browser**, only the ids of the workspace and spaces that were open last.
- It asks for changes every 15 seconds while it is seen.
- Files need a storage whose bucket allows the website (CORS), as for [Engage](../engage/README.md#rules).

```sh
pnpm --filter tacktick build    # writes dist; a release build of twodb-server takes it into the program
```

The tests are in `crates/twodb-server/tests/tacktick.rs`: a real browser with the real server, plugin and file storage.
