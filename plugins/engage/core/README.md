# engage-core

Everything about mail, calendars and contacts that needs neither the kernel nor a database.

## Rules

[`rules`](src/rules/) has the answers of the methods, what a user may change, and what follows from it. The server and [engage-client](../client/README.md) both use them, so an app without a network does the same as the website.

- They read and write through `Rows` and `Changes` ([`store`](src/rules/store.rs)). The server puts its transaction there, an app the copy on the device.
- Each table is a `Table`: `check` says whether a change is allowed, `follow` does what comes after it.
- What only the server can do afterwards, like telling Google or clearing up, is `also(..)`.
- `ON_DEVICE` marks the few places where a device has to do something else, because the server comes later. **On the server nothing may depend on it.** Test a new rule with `same` and `offline` of engage-client.

Apps leave out the feature `provider`, and with it the network.

## Providers

A provider brings mail in and sends it. [`provider`](src/provider/mod.rs) has a trait for each area, so another provider is a new implementation:

| Trait | Built in |
|---|---|
| `Mail` | `google::Gmail`, `imap::Imap` (with SMTP) |
| `Calendars` | `google::GoogleCalendars` |
| `Contacts` | `google::GoogleContacts` |

They keep nothing on disk and know no tables. `Http` and `Connector` come from outside, so the rules for addresses are those of the server.

```rust,no_run
use engage_core::provider::{Mail, imap::{Imap, ImapAccount, presets}};

# async fn f() -> Result<(), Box<dyn std::error::Error>> {
let connector = twodb_http::Connector::new(&[])?;
let fastmail = presets().into_iter().find(|p| p.id == "fastmail").unwrap();
let mail = Imap::new(connector, ImapAccount { imap: fastmail.imap, smtp: fastmail.smtp, user: "me@fastmail.com".into(), password: "…".into() });
mail.check().await.map_err(|e| e.message)?;

let start = mail.new(None).await?.cursor;         // first, so nothing is missed in between
let page = mail.old(None).await?;                 // then page after page with `next`
let new = mail.new(start.as_deref()).await?;      // and from time to time
# Ok(()) }
```

- **Nothing is changed at the provider** but sending, the copy in "Sent" (IMAP), and events and contacts that are written on purpose. Reading a mail does not mark it as read.
- Save a cursor together with what came with it. The same cursor gives the same again, so a crash loses nothing.
- Cursors and pages are text without a meaning for others. If the provider forgot one, the error is `CursorGone`: compare `ids()` and take a new cursor.
- A page has at most 50 mails and about 20 MB. A larger mail comes alone, and after 100 MB it is cut (IMAP).
- `Later` is never longer than a day, whatever a server asks for.
- Passwords and tokens are not in `Debug` and not in errors, also if the server repeats them. The text of an error can have words of the server in it, so write only `error.code()` into logs.
- What a server sends is limited, so an endless reply ends as `Connection` and does not fill the memory.

### Sending

`send` answers `Sent::Unsure` if the connection broke when the mail may already have been accepted. Every error means that it was not sent. Nothing is sent twice by itself.

- **SMTP:** all recipients or none. The copy in "Sent" is made afterwards, unless the server has made it. If that fails, the mail is still sent.
- **Gmail** may give a mail another `Message-ID`, which is then in `Sent::Yes`. So ours is also in the header `X-Engage-ID`, and `was_sent` looks for both. Ask only after a minute.
- With SMTP, `was_sent` never says `Some(false)`, as nobody can know.

### IMAP

- A mail or folder that the server refuses to give is tried again for 30 minutes (`skip_after`), or for 12 hours if it is five or more at once. After that it is left out, with a line in the log. Keep the same `Imap` for all tries, as only it knows since when.
- Folders are found by their marks (`\Sent`), otherwise by usual names in several languages. "All Mail" and drafts are left out.
- `wait` uses `IDLE` on a connection of its own, begun again every 15 minutes. It may be given up at any time. Without `IDLE` it says `false`.
- One `Imap` does one thing at a time. To read old mail without delaying new mail, use two.
- Only encrypted connections. Proton Bridge has its own certificate: `check` gives its `fingerprint`, which goes into `Server`.

### Google

`Setup::start` gives the page at Google, `finish` the tokens and the address, `revoke` ends the access. Make one `Access` for each account and use copies of it: it renews the token and shares the quota. Save `access.tokens()` if they changed. `ends` says when the user has to sign in again, if Google tells.

| `Scope` | Asks for |
|---|---|
| `Mail` | `gmail.readonly`, `gmail.send` |
| `Calendars` | `calendar.calendarlist.readonly`, `calendar.events` |
| `Contacts` | `contacts` |

- If the access has ended or was withdrawn, everything answers `SignIn`, without trying again.
- If only calendars or contacts were not allowed, those answer `NotAllowed`, and mail goes on.
- A mail that Google cannot give is tried again for 30 minutes (`Service::skip_after`). After that it is left out, with a line in the log, but only if Google gives us other mails. `Access` knows since when, so keep it.
- Old mail uses at most two thirds of the 6,000 units a minute.
- Events and contacts: only what is different is written, so Google keeps what we do not know. If the `etag` is another one by now, the error is `Changed`.
- A changed day of a series is an event with `series` and `instead_of`. One that is left out has the state `Cancelled`, or is in `skipped`.
- Not taken over: single days added to a series (`RDATE`), a second rule, and places of work.

### Calendar links

`link::fetch(&http, url, etag)` gives the bytes of a calendar, or `NotModified`. Up to 5 redirects, each address checked, at most 20 MB. Errors never have the link in them.

### Tests

```sh
DOVECOT=$(nix build --no-link --print-out-paths nixpkgs#dovecot) cargo test -p engage-core --test provider
```

Without `DOVECOT`, the tests with a real IMAP server are skipped. Google and SMTP are made up; no test uses a real account. `presets_exist` is ignored, as it needs the internet: it looks whether the servers in `presets()` are there, without signing in.
