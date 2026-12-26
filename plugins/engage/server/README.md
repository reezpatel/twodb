# engage

The plugin on the server: mail of Gmail and of mail servers (IMAP), calendars, contacts and SMS, for the website, apps, scripts and other plugins. What can be asked is in [engage-api](../../../contracts/engage-api/README.md), and how to talk to providers in [engage-core](../core/README.md).

What the methods answer, and what a user may change, is in `rules` of engage-core, as [apps](../client/README.md) do the same without a network. Here is what needs the server.

**There is no app for the phone yet.** Everything SMS needs is here and in engage-client, and the website shows it once a phone has synced its first line.

## Setting it up

| For | Needed |
|---|---|
| Files, and the originals of mails | S3. Its bucket allows the website: `GET` and `PUT` from the address of the server, with the headers `content-type` and `if-none-match` |
| Gmail | The client at Google with which people sign in to the server (`GOOGLE_CLIENT_ID`), or another one that a super admin enters in the settings of Engage. The page there shows the address that has to be registered at Google |
| Google calendars and contacts | In the same project at Google, the Google Calendar API and the People API are switched on, and these scopes are allowed: `calendar.calendarlist.readonly`, `calendar.events`, `contacts` |
| Reminders while Engage is closed | Nothing. The user allows them in each browser, under Settings, Notifications |
| A mail server in the own network, e.g. Proton Bridge | Its host in `TWODB_PRIVATE_HOSTS`. Only then may it have a certificate of its own: the one it shows when the account is added is remembered, and no other is accepted later |

## Parts

| File | What |
|---|---|
| `accounts` | Signing in, settings, removing, `engage.start` |
| `providers` | The connection of each account, passwords and tokens. `use_providers` puts others there for tests |
| `fetch` | New and old mail, waiting for mail, what to do when a provider fails |
| `receive` | Takes a mail over: conversation, rules, original |
| `methods`, `store` | The methods that need only the tables, and the tables as `engage-core` wants to see them |
| `search`, `files`, `order` | Search in steps; originals, attachments and pictures; running a rule on old mail |
| `drafts`, `send` | Writing, and sending once |
| `upkeep` | Snoozed mail, trash, the end of an access, clearing |
| `calendar`, `events` | What becomes of calendars when an account or a member comes or goes, and where events came from |
| `invites` | Invitations and answers by mail |
| `links` | Calendars that are followed by their link (ICS) |
| `soon` | Reminders |
| `contacts` | Merging, clearing |
| `google_calendar`, `google_contacts` | Both ways with Google |
| `outbox` | What was changed here and still has to go to Google |
| `sms` | Giving up messages that wait too long, clearing |

## How it works

- **Mail comes in twice without harm.** `fetched` knows every id. The cursor moves in the last transaction, after the originals are stored, so a crash repeats a page.
- **Nothing slow in a transaction.** Asking a provider, reading a mail and storing a file happen in between.
- **A mail is never sent twice by itself.** Before it is handed over, `send` says `began`. If the result is lost, the provider is asked after a minute. If it cannot tell, the draft becomes `unsure`, and the user decides.
- **An account that fails** is asked less and less often, up to once an hour. The user is told after 5 failures in a row, or at once if the provider refuses. `needs_sign_in` stops it until the next sign-in.
- **If a provider forgets the cursor,** all ids are compared. What is newer than the newest mail counts as new; everything else comes in quietly.
- **Clearing** an account goes in steps of 100 rows. The password goes first, in the same transaction that removes the account.
- **Apps that were offline** write the tables. What has to follow is in `follow` of each table in `engage-core`, so methods and offline edits do the same.
- Logs have ids and codes, never addresses, subjects or what a provider said.

### Calendars

- **A series is one row.** A changed day is another row with `series_id` and `instead_of`; its id is made from both, so all devices make the same one. A day that is left out is in `skipped` of the series.
- **Changing all of a series** moves changed and left-out days along. "From here on" ends the old series and begins a new one.
- A calendar can be shared with members, or with everybody, also those who come later. Whoever has it can write into it. Those of an account cannot be shared.
- **Invitations by mail** go into a calendar that only the user sees, unless Google has the calendars of the account. Only the sender who invited can change or cancel it. What says a wrong sender (`verified` is `fail`), or lies in spam, does nothing.
- To invite others from a calendar of TwoDB, a mail account is needed. In a calendar of Google, Google writes the mails.
- A calendar by link is read every hour. If that fails, the events stay, and `problem` says why.
- **A reminder** goes to the browsers that allowed it. Open pages ask `engage.event.reminders`. After a pause of the server, what is more than a day late is left out.

### Google, both ways

- First what is new there is read, every 2 minutes (contacts: every 10), then what was changed here is sent. A change here starts it at once.
- **Nothing goes in circles.** Only changes by users get into `push`. What comes from Google is written without `on_change`, and what we sent comes back with the `etag` we know.
- **Changed on both sides: the later change wins**, for the whole event or contact. A change wins over deleting.
- **Nothing is made twice.** An event gets its id at Google before it is sent. A contact cannot, so one whose answer got lost is found by its content.
- If Google refuses a change, it is taken back here, and `calendars_problem` or `contacts_problem` of the account says so for a day.
- **Without the permission** these are `needs_permission`, and nobody asks Google again until the user has allowed it (`engage.account.begin` with `calendars` or `contacts`). Mail does not notice.
- Groups that only exist here stay here. Pictures come from Google, but do not go there.

### SMS

- **The phone uses its tables only.** It adds lines, conversations and messages, with the ids of `SmsThreadRow::id_of` and `SmsRow::id_of`, so importing twice does nothing.
- **To send,** it takes rows with the state `queued`, first sets `sending`, syncs, sends, and then says `sent`, `delivered` or `failed`. A row it cannot set to `sending` was taken back or given up.
- What waits for a day becomes `failed`, so nothing goes out by surprise. After 10 minutes of `sending` it is `unsure`.
- The server finds codes for signing in, applies blocked numbers, and keeps `seen_at` of a line honest if the clock of the phone is wrong.

## Tests

```sh
export DOVECOT=$(nix build --no-link --print-out-paths nixpkgs#dovecot)
cargo test -p engage
cargo test -p twodb-server --test engage_real   # mail in a browser, needs CHROMIUM and RUSTFS too
cargo test -p twodb-server --test engage_plan   # calendar, contacts and SMS in a browser, the same without DOVECOT
```

`made_up.rs` has a provider for each address, with everything that can go wrong. The calendars and contacts of its Google are those of the tests of `engage-core` (`google_things.rs`). `crash_after` stops all work after a number of steps, as if the server had crashed.
