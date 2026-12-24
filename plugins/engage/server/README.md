# engage

The plugin on the server: mail of Gmail and of mail servers (IMAP), for the website, apps, scripts and other plugins. What can be asked is in [engage-api](../../../contracts/engage-api/README.md), and how to talk to providers in [engage-core](../core/README.md).

**So far only mail.** Calendars, contacts and SMS answer with empty lists or `engage.not_yet`. Their tables are there already.

## Setting it up

| For | Needed |
|---|---|
| Files, and the originals of mails | S3. Its bucket allows the website: `GET` and `PUT` from the address of the server, with the headers `content-type` and `if-none-match` |
| Gmail | The client at Google with which people sign in to the server (`GOOGLE_CLIENT_ID`), or another one that a super admin enters in the settings of Engage. The page there shows the address that has to be registered at Google |
| A mail server in the own network, e.g. Proton Bridge | Its host in `TWODB_PRIVATE_HOSTS`. Only then may it have a certificate of its own: the one it shows when the account is added is remembered, and no other is accepted later |

## Parts

| File | What |
|---|---|
| `accounts` | Signing in, settings, removing, `engage.start` |
| `providers` | The connection of each account, passwords and tokens. `use_providers` puts others there for tests |
| `fetch` | New and old mail, waiting for mail, what to do when a provider fails |
| `receive` | Takes a mail over: conversation, rules, original |
| `threads`, `search`, `files`, `order` | Lists and changes; search; originals, attachments and pictures; labels, rules, senders, settings |
| `drafts`, `send` | Writing, and sending once |
| `checks` | What a user may change, by a method or offline |
| `upkeep` | Snoozed mail, trash, the end of an access, clearing |
| `calendar`, `contacts`, `sms` | Only what the website needs to run without them |

## How it works

- **Mail comes in twice without harm.** `fetched` knows every id. The cursor moves in the last transaction, after the originals are stored, so a crash repeats a page.
- **Nothing slow in a transaction.** Asking a provider, reading a mail and storing a file happen in between.
- **A mail is never sent twice by itself.** Before it is handed over, `send` says `began`. If the result is lost, the provider is asked after a minute. If it cannot tell, the draft becomes `unsure`, and the user decides.
- **An account that fails** is asked less and less often, up to once an hour. The user is told after 5 failures in a row, or at once if the provider refuses. `needs_sign_in` stops it until the next sign-in.
- **If a provider forgets the cursor,** all ids are compared. What is newer than the newest mail counts as new; everything else comes in quietly.
- **Clearing** an account goes in steps of 100 rows. The password goes first, in the same transaction that removes the account.
- Logs have ids and codes, never addresses, subjects or what a provider said.

## Tests

```sh
export DOVECOT=$(nix build --no-link --print-out-paths nixpkgs#dovecot)
cargo test -p engage
cargo test -p twodb-server --test engage_real   # in a browser, needs CHROMIUM and RUSTFS too
```

`made_up.rs` has a provider for each address, with everything that can go wrong. `crash_after` stops all work after a number of steps, as if the server had crashed.
