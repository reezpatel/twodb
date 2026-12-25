# engage

Engage as a website: mail, calendar, contacts and SMS at `/engage` of a TwoDB server. The screens are in [engage-ui](../engage-ui/README.md); this is what they need from a browser.

| Part | What it does |
|---|---|
| `src/main.tsx` | Starts the website with [app-kit](../app-kit/README.md), which signs in and chooses the workspace and the spaces |
| `src/host.ts` | The `Host` of app-kit, and opening `mailto:` links |
| `src/worker.ts`, `public/sw.js` | Reminders of events while Engage is closed |
| `src/Connected.tsx` | `/engage/connected`, where Google sends the browser back |

## Addresses

| Address | Screen |
|---|---|
| `/engage/mail/<view>/<conversation>` | `inbox`, `starred`, `snoozed`, `sent`, `drafts`, `archive`, `all`, `spam`, `trash`; `?account=` and `?label=` show only a part |
| `..?write=<draft>` | The mail that is written, over any other screen. `/engage/write/<draft>` leads there |
| `/engage/calendar/<day, week, month, list>/<date>` | The calendar |
| `/engage/contacts/<id>`, `/engage/sms/<conversation>`, `/engage/search?q=` | The others. SMS is only there once a phone has synced |
| `/engage/settings/..` | Accounts, labels, rules, notifications, general, server |
| `/engage/mail/inbox?mailto=<link>` | Writes a mail for a `mailto:` link of another website |
| `/engage?workspace=<id>` | Opens a certain workspace. The hub links to it |

## Rules

- **Nothing of a mail is stored in the browser.** Only the ids of the workspace and spaces that were open last are in `localStorage`. The service worker shows reminders and stores nothing.
- The page reaches the server and the file storage, nothing else. `twodb-server` sets these rules for `/engage`.
- The bucket has to allow the website (CORS): `GET` and `PUT` from the address of the server, with the headers `content-type` and `if-none-match`.

## Work on it

```sh
pnpm --filter engage build    # writes dist; a release build of twodb-server takes it into the program
pnpm --filter engage check    # the types
```

The tests are in `crates/twodb-server/tests/engage*.rs`: a real browser, the real server and a made-up plugin. `engage_real.rs` has the real plugin, a mail server and a file storage; `engage_plan.rs` the real plugin with a made-up Google and phone.
