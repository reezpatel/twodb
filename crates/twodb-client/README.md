# twodb-client

The Rust side of every TwoDB app that works offline. It signs in, keeps an encrypted copy of each workspace, syncs it, gives data to the screens, calls methods and sends files. It knows nothing about Tauri, Android or a certain plugin.

```rust,no_run
use std::sync::Arc;
use twodb_client::{Client, MemorySecrets, Settings};
use twodb_contract::prelude::*;

mod shop_api {
    use twodb_contract::prelude::*;
    contract!("shop", tables = [ItemRow]);
    #[table(sync, spaces, visible = "workspace")]
    pub struct ItemRow {
        pub id: Id<ItemRow>,
        pub title: String,
        #[merge(sum)]
        pub quantity: i64,
    }
}
use shop_api::ItemRow;

# async fn example() -> Result<()> {
// `MemorySecrets` is for tests. An app brings its own `Secrets`, for the keychain of the system.
let settings = Settings::new("/path/of/the/app", Arc::new(MemorySecrets::default()), "twodb://signed-in").contract::<shop_api::Contract>();
let client = Client::open(settings).await?;

// Open this in the browser of the system. It comes back with a link that opens the app.
let address = client.start_sign_in("twodb.example.com", "Asha's phone").await?;
# let link = "";
let me = client.finish_sign_in(link).await?;

let w = client.workspace(me.homes[0]).await?;
let items = w.read(|rows| rows.all(ItemRow::query().filter(ItemRow::QUANTITY.lt(5)).limit(50)))?;
w.edit(|tx| tx.add(&items[0].id, ItemRow::QUANTITY, 10))?; // saved now, sent a moment later
let mut changes = w.watch(&["shop__item"])?;
while let Some(tables) = changes.next().await {
    println!("read again: {tables:?}");
}
# Ok(()) }
```

It needs a Tokio runtime. Reading and changing rows is not `async`: it takes no network, but may wait for the disk, so do not do it on the thread that draws the screen.

## Workspaces on the device

A **home** is one workspace of one user on one server. An app can have several.

| Task | How |
|---|---|
| Sign in with the browser | `start_sign_in`, `finish_sign_in`. It goes on if the system ends the app in between |
| Sign in without one | `start_pairing` shows a code; `finish_pairing` every few seconds |
| The same, with a key that can do less | `start_limited_pairing`, for programs that others could take the key from |
| List and open | `homes`, `workspace` |
| Sign out | `sign_out(id, false)`. If something was not sent, it gives `workspace.unsent` and does nothing: ask the user, then `sign_out(id, true)` |
| Learn that a copy was deleted | `next_removed`. It says why, and what had not been sent. Remembered over a restart |

**The copy is deleted** (database, files and both keys) only in these cases:

| When | |
|---|---|
| The user signs out | |
| The server answers a sync with 401 and `key.revoked` | The access was taken away |
| The server was not reached for 30 days | Also checked at the start, where the server is asked once more. `State::days_left` warns from day 20 on |

- No other error deletes anything. A locked keychain does not either: `Secrets::get` must then give an error, not `None`.
- The 30 days are counted from the server's time and from that of the device, and the shorter one counts. So a clock that is always wrong, or was put right, does no harm.
- **A clock that jumps 30 days ahead while there is no network does delete the copy.** Without a server, nobody can tell the difference.
- If the app is killed while deleting, it goes on at the next start.
- Signing in again ends the old key. If the reply with the new one is lost, nothing is deleted: the sync says `key.missing` until the user has signed in once more.
- If the key of the database is lost or wrong, everything is downloaded again, and `State::started_again` is true until that is done and the app starts again. Unsent edits are gone then.

## Sync

It runs by itself: 0.7 seconds after an edit, every 10 seconds while the app is in front, and with longer and longer pauses after failures (5 seconds to 5 minutes). `Settings::timing` changes that.

| Tell it | When |
|---|---|
| `client.set_in_front(bool)` | The app comes to the front or leaves it |
| `client.network_changed()` | There is a network again, or another one |
| `workspace.sync_now()` | The user pulls down the list. It waits for the result |
| `workspace.sync_for(limit)` | Work in the background with a time limit. False: there is more to do |

`state()` and `watch_state()` have what a screen shows: last sync, problem, unsent edits, the first download, files, and tables that wait because app and server do not fit together. An edit that the server refuses is undone, and stays in `refused()` until it is dismissed.

## Rows

| | From Rust | From a screen, as JSON |
|---|---|---|
| Read | `read(\|rows\| ..)` with `get`, `all`, `first`, `count`, and the same `Query` as in plugins | `screen_rows`, `screen_count`, `screen_row` |
| Change | `edit(\|tx\| ..)` with `insert`, `edit`, `add`, `delete`, `set_spaces` | `screen_edit`, several together or none |
| Watch | `watch(tables)` | The same |

```json
{ "table": "shop__item", "where": { "quantity": { "lt": 5 }, "title": "Screws" }, "order": ["-title"], "limit": 50 }
{ "do": "add", "table": "shop__item", "key": ["01K8Z3N5QW7V2M4T6R8Y0B1CDE"], "values": { "quantity": -1 } }
```

- Names of tables and columns are looked up in the contracts, and values are always bound. A screen can never send SQL.
- JSON rows look like the TypeScript types of the contract.
- `select_spaces` filters what is read and says where new rows go. Everything is on the device anyway.
- For `sum` columns, a screen says how much to add. In Rust, `edit` sends the difference.
- Only the server changes `kernel__` tables; reading them is fine.
- The checks of a plugin run on the server, so an edit can be refused later. `refused()` gives each with its reason and the row as the user had it, until `dismiss_refused`.
- `members()` gives everybody with their names. The names are asked for after a sync, when somebody is new, and otherwise once an hour.
- `in_spaces(&[..])` looks at other spaces than the selected ones, and `call_in`, `call_json_in` ask the server about others.
- `set_note` keeps something for the app itself in the same transaction, and `all_sent` says whether the server already had everything before it. The server applies what was deleted first, then the rest table by table.

## Search

```rust,ignore
let settings = settings.search(Search::<ItemRow>::new().text(ItemRow::TITLE).text(ItemRow::TAGS));
w.read(|rows| rows.all(ItemRow::query().search("red wi*")))?;
```

- The app names the columns, the same as the plugin does with `r.search`. Then both find the same rows. Contracts do not say it.
- It works without a network, and for screens with `"search"`. A table without one gives `search.not_here`.
- The first start after a search was added or changed takes longer, as every row is read once.
- The index is in the encrypted file. It knows which words are in a row, but not the text.

## Calls

`call(request)` and `stream(request)` for the methods of a contract, `call_json` and `stream_json` for screens and the server's own methods. They use the key of the device and the selected spaces.

Errors are `twodb_contract::Error`; look at `code`. `server.unreachable` means no network, `server.wrong_certificate` that it is not the right server (nothing was sent to it), `server.failed` that something else answered. Methods for super admins and `kernel.account..` need somebody who signed in through the browser less than 10 minutes ago, and otherwise give `session.ended`.

## Files

```rust,ignore
let file = w.add_file(reader, "image/png")?;              // copied and encrypted; works offline
w.edit(|tx| {
    let row = tx.edit::<NoteRow>(&id, |n| n.photo = Some(file.id))?;
    tx.send_file(&file, &row)                             // sent once the server has the row
})?;
let mut picture = w.open_file(&RowAt::of(&row), id_of_file, FileVersion::Small).await?;  // `Read` and `Seek`
```

- `uploads()` lists what still has to be sent: `waiting`, `uploading`, `no_space` (tried again every 10 minutes) and `failed` (`retry_upload`).
- After a restart, an upload starts again from its beginning. S3 gets each file in one piece.
- If the storage cannot be reached, only one file is tried each time. One that fails again and again comes last, so it does not stop the others.
- A smaller version of an image needs the network once. Without it, the original is given instead if it is on the device.
- If the row is deleted, refused, or gets another file, the old one is removed from the device.
- Opened files stay on the device, up to `Settings::keep_files` for each workspace. Those not opened for the longest time go first; files that still have to be sent never do.

## How it is protected

- **Database:** SQLCipher, with a random key for each workspace. Temporary data stays in memory.
- **Files:** ChaCha20-Poly1305 in pieces of 64 KB, each file with a key made from the key of the database. A changed, cut or swapped file does not open.
- **Keys** are only in `Secrets`. `homes.json` has addresses, ids and times, but no names or secrets.
- **Server and file storage:** only `https`, except on the same computer.
- It does not protect against somebody who uses the unlocked device, or a program that runs as the same user.

## SQLCipher and the server

This crate switches on `rusqlite/bundled-sqlcipher-vendored-openssl`. Cargo joins features only of what is built together:

| Command | SQLite |
|---|---|
| `cargo build -p twodb-server` | Plain, as if this crate did not exist |
| An app, or `-p twodb-client` | SQLCipher |
| `cargo test --workspace`, `cargo build --workspace` | SQLCipher for all. It works like the plain one until a key is set |

**Always build the server with `-p twodb-server`.** The first build with SQLCipher also builds OpenSSL, which needs `perl` and `make`.

## Not there yet

- **A refused edit can be undone without a message**, if the app is killed in the moment between saving the reply and saving the list. `db-sync` would have to save both together.
- **Secrets for the Mac and Android.** The apps bring them.
- **News from the server.** It has to be asked, every 10 seconds while the app is in front.

## Tests

Against a real server in the same process, with a network that fails in several ways. Those for files need `rustfs`, and are skipped without it.

On a Mac, a program may open only 256 files at first. Run `ulimit -n 4096` before the tests. `cc` must be the one from Apple; with another one first in `PATH`, set `CC=/usr/bin/cc`, `CXX=/usr/bin/c++`, `AR=/usr/bin/ar` and `CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=/usr/bin/cc`.

```sh
RUSTFS=$(nix build --no-link --print-out-paths nixpkgs#rustfs)/bin/rustfs cargo test -p twodb-client
```

For Android, where it is only built, not tested, with the NDK in `NDK_HOME`:

```sh
TC=$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin
PATH=$TC:$PATH CC_aarch64_linux_android=aarch64-linux-android24-clang AR_aarch64_linux_android=llvm-ar RANLIB_aarch64_linux_android=llvm-ranlib \
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=aarch64-linux-android24-clang cargo build -p twodb-client --target aarch64-linux-android
```
