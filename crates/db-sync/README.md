# db-sync

Offline sync for SQLite. A server (the **hub**) holds all the data. Each **device** keeps the part its user may see, can edit it offline, and catches up later.

- Apps read and write with normal SQL. Triggers record what has to be synced.
- The hub decides who receives and who may change each row.
- One sync is one request and one reply. You choose how to send the bytes.
- Nothing is lost or counted twice if the connection drops or the app is killed.

**Status:** works and is tested. The TwoDB server uses it; no app does yet. See [Limits](#limits).

## Quick start

```rust
use db_sync::{Device, Hub, Outcome, Schema, Table};
use rusqlite::Connection;

// 1. Describe the tables. An app may leave out tables it does not need.
let schema = Schema::new().table(
    Table::new("item", &["id"]).text("name").sum("quantity"),
);

// 2. Open both sides. The tables are created for you.
let mut hub = Hub::open(Connection::open_in_memory()?, schema.clone())?;
let mut phone = Device::open(Connection::open_in_memory()?, schema)?;

// 3. Use normal SQL, online or offline.
phone.conn().execute(
    "INSERT INTO item(id, name, quantity) VALUES('i1', 'Screws', 10)", [],
)?;

// 4. Sync.
let report = loop {
    let request = phone.request()?;
    let reply = hub.handle("asha", &request)?; // normally over the network
    if let Outcome::Done(report) = phone.receive(&reply)? {
        break report; // `More` has a report too, see "Large syncs"
    }
};
assert!(report.refused.is_empty());

let n: i64 = hub.conn().query_row("SELECT quantity FROM item", [], |r| r.get(0))?;
assert_eq!(n, 10);
# Ok::<(), Box<dyn std::error::Error>>(())
```

The loop is needed because a large sync comes in pages (`Outcome::More`), and because the hub sometimes asks the device to send its request again (`Outcome::Repeat`), for example after the user joined a chat.

**The user name passed to `hub.handle` must come from your sign-in, never from the device.**

## Columns

| Method | Type | If two devices change it |
|---|---|---|
| `text`, `integer`, `real` | Not null, with an empty or zero default | The latest edit wins |
| `nullable(name, Type)` | Any type, may be null | The latest edit wins |
| `max` | Integer | The highest value wins, e.g. a read position |
| `sum` | Integer | All changes are added up, e.g. a stock quantity |

More rules:

- Edits to different columns of a row are all kept.
- A delete wins over edits made at the same time. The id may be used again later.
- If two devices create the same id, the first to reach the hub wins. Only `max` columns are merged.
- For tags, members or reactions, use a small table with one row each. Then nobody's additions are lost.
- A wrong device clock does no harm, unless it is changed between the edit and the sync.

## Who gets a row

Without a setting, every user gets every row. Three settings limit that:

| Setting | Who gets the row |
|---|---|
| `.scope("user", "owner")` | The user named in the `owner` column |
| `.scope("conv", "conv_id")` | Users who were given that value by a **grant** |
| `.parent("ticket", "ticket_id")` | Whoever gets the parent row. The row is deleted together with its parent |

A grant is a query that lists what a user may see. This is a private chat:

```rust
use db_sync::{Schema, Table};

let schema = Schema::new()
    .table(Table::new("conv", &["id"]).text("title")
        .scope("conv", "id")
        .insert_if("1")) // anyone may start a chat
    .table(Table::new("member", &["conv", "user"])
        .scope("conv", "conv")
        // The first member adds themselves. After that, members add others.
        .insert_if("(r.user = ?1 AND NOT EXISTS(
                        SELECT 1 FROM member m WHERE m.conv = r.conv AND m._id <> r._id))
                    OR EXISTS(
                        SELECT 1 FROM member m WHERE m.conv = r.conv AND m.user = ?1 AND m._id <> r._id)"))
    .table(Table::new("message", &["id"]).text("conv").text("sender").text("body")
        .scope("conv", "conv")
        .rule("r.sender = ?1")) // only change your own messages
    // Tables the query reads, then (kind, value) for user ?1.
    .grant(&["member"], "SELECT 'conv', conv FROM member WHERE user = ?1");
# db_sync::Hub::open(rusqlite::Connection::open_in_memory()?, schema)?;
# Ok::<(), Box<dyn std::error::Error>>(())
```

When a user loses access, their device removes its copy at the next sync. Nothing is deleted for others.

### Labels: choosing what to keep

A label, such as a space or project, only filters. **It protects nothing:** every user may pick any value.

```rust
# use db_sync::{Device, Schema, Table};
# use rusqlite::Connection;
let schema = Schema::new()
    .label("space")
    .table(Table::new("ticket", &["id"]).text("space").text("title").scope("space", "space"));
let mut device = Device::open(Connection::open_in_memory()?, schema)?;
device.select("space", &["work", "home"])?; // takes effect at the next sync
# Ok::<(), Box<dyn std::error::Error>>(())
```

Until a device selects something, it gets no rows with that label.

## Who may change a row

A user can only change rows they may see. Two SQL conditions refine this. In both, `r` is the row and `?1` the user.

| Setting | Meaning |
|---|---|
| `rule` | An extra condition. It must hold before and after the change, so nobody can give away or take over a row |
| `insert_if` | Used instead of the "may see it" check for **new** rows, when the row itself creates the access, such as a new chat. A `rule` still applies |

Refused edits are undone on the device and listed in `report.refused`. If a reply gets lost, the list comes again with the next one.

The hub's own SQL is not checked against these rules.

### In Rust

`hub.handle_with(user, &request, &mut hook)` calls your [`Hook`] for each edit that the rules above allow, in the transaction that saves it.

| Function | For |
|---|---|
| `wants` | Which tables it is called for |
| `check` | Refuse an edit, with a code and a message for the user |
| `changed` | Do more, such as giving a ticket its number. What it writes reaches the devices too |
| `end` | After all edits of a request |

`Stop::Refuse` undoes one edit. `Stop::Fail` means something is broken: nothing of the request is saved, and the device keeps its edits. The hook may run again for the same edits, so do nothing outside the database in it.

## Large syncs

A reply is about 4 MiB before packing (`hub.set_page`). A larger sync comes in pages:

- Each page is saved at once. After a lost connection or a restart, the device goes on where it stopped.
- `Outcome::More` means there is more; call `request()` again. `report.add(..)` joins the reports.
- A child never arrives without its parent.
- While a table is downloaded again, its old rows stay visible. `device.is_partial()` says whether something is still to come.

## Only recent rows

`.window("at", Duration::from_secs(90 * 86_400))`, set on the hub: devices keep only rows whose `at` (milliseconds since 1970) is in the last 90 days. The hub keeps all.

- Rows that get too old are removed from devices at the next sync. One that becomes newer is sent.
- An edit that was not sent yet is never lost, even if its row is too old by now.
- Children follow their parent. A longer window brings the older rows.

## Rules to follow

1. **Write only through `hub.conn()` and `device.conn()`.** Writes to synced tables fail on other connections.
2. **Ids** are text, not empty, and never change.
3. **The schema only grows.** See [Schema versions](#schema-versions).
4. **Update the hub before the apps.**
5. **One device database per user.** Never copy it to another device.
6. **Do not use** table names starting with `_sync_` or the column `_id`. They belong to the library.

You choose the SQLite settings. For database files, `PRAGMA journal_mode=WAL` is a good default.

## Schema versions

Hub and apps each open their database with the schema of their own version. Tables and columns are matched **by name**, so they may differ in number and order.

| Situation | What happens |
|---|---|
| App with only some of the tables | Works. It gets and sends only those |
| Old app, new hub | Works. The device does not get new tables and columns. Rows it creates get the default values |
| New app, old hub | Tables the hub does not fully know **wait**: their rows stay as they are and their edits are kept. Everything else syncs. Once the hub is updated, the edits are sent and the table is downloaded |
| Different type, merge setting, id or scope | That table waits, everything else syncs |
| App older than allowed | With `.version(n)` in the app and `.minimum(n)` on the hub, the table waits until the app is updated |
| App was updated | `Device::open` adds the new tables and columns and keeps unsent edits. The next sync downloads the tables that changed |

`report.waiting` lists the waiting tables with a reason: `HubOutdated`, `AppOutdated`, `Different` or `Paused`. Some tables wait together:

- a child table waits with its parent;
- if a table read by a grant waits, so do all tables whose rows need a grant. Otherwise the hub would refuse the first message of a new chat.

**Changing the schema:** add tables and columns wherever you like. Never remove or rename them while apps still use them (see `minimum`), and never change a type, merge setting or id; add a new column instead. `open` returns `Error::Schema` if a database does not fit. An intentional owner-to-workspace scope upgrade is the one exception: declare the exact old kind with `Schema::share`. The hub replays existing rows and devices reload the table without losing unsent edits; older apps keep their data and wait until updated.

The device describes its tables once. After that it sends only a hash, and the hub asks again after a restart.

## Everyday tasks

On the hub:

| Task | How |
|---|---|
| Change data on the server | Normal SQL on `hub.conn()`. Devices get it at their next sync |
| Limit the change history | `hub.trim(keep)` keeps the newest `keep` changes. Devices further behind download everything again and keep their unsent edits |
| The same by time | `hub.trim_older(time)`, called regularly |
| Stop syncing a table for now | `hub.pause(tables)`. It waits on the devices, and edits are kept |
| Restore a backup | Call `hub.restored()` once afterwards, or `Hub::mark_restored` for a file that is not open. Devices then download everything again |
| Limit request size | `hub.set_max_request(bytes)`, 64 MiB by default after unpacking |

After a restore, changes that had already been synced but are missing from the backup are lost, even if a device still had them.

On a device:

| Task | How |
|---|---|
| Update the screen | `report.changed` lists the tables that may look different |
| Show "not synced yet" | `device.has_unsent()` |
| Retry after an error | Call `request()` again. The same edits are not applied twice |

The app may keep writing between `request()` and `receive()`. Those edits go with the next sync.

## How it works

The hub gives every change a number. A device remembers the last number it saw.

1. The device sends its unsent edits and that number.
2. The hub checks and applies the edits in one transaction.
3. It replies with everything newer that this user may see.
4. The device applies the whole reply, or nothing.

Edits travel in numbered batches. The hub remembers the last batch of each device, so a repeated one is not applied again.

| Extra table | Where | Holds |
|---|---|---|
| `_sync_log` | Hub | One small entry per change |
| `_sync_clock` | Hub | Time and device of the last edit, only for columns edited after creation. What a hook wrote has the device that caused it, so later edits of that device win |
| `_sync_out`, `_sync_deleted` | Device | Edits that still have to be sent |
| `_sync_sent` | Device | What was sent last, until the hub has answered. Without an answer, the same is sent again, but for rows that were deleted since |

A few small tables also hold the schema, devices, scopes, position, refused edits and unfinished downloads.

## Limits

Not built yet:

- **Browsers.** Not supported, and not planned for now.
- **Several scopes per row**, such as a row in two spaces, or one that is private *and* in a space.
- **Partial rows**, such as large columns that are loaded when needed.
- **Uploads in pages.** Offline edits are sent in one message, up to the request limit.

Fixed limits: 127 tables, 250 columns per table, and one parent level (a child table cannot have children). A child's id must include the parent's id, and the parent must have a single id column.

Not tested: a real phone, a real network, and many devices at once.

## Speed

250,000 messages and 50,000 tickets on one computer, without a network. Median of 5 runs.

| | db-sync | SQLite-Sync 1.2.4 | No sync |
|---|---|---|---|
| One new message arrives | 0.04 ms | 0.68 ms | |
| First sync, 160,000 rows | 0.32 s | 5.7 s | |
| Upload 15,500 offline edits | 99 ms | 358 ms | |
| 10,000 single writes on the hub | 123 ms | 211 ms | 92 ms |
| Hub file | 149 MB | 241 MB | 143 MB |
| Device file | 72 MB | 121 MB | |

The SQLite-Sync numbers come from one earlier measurement on the same computer and are stored in `examples/bench/sqlite-sync.tsv`.

## Tests

```sh
cargo test --release -p db-sync
cargo run --release -p db-sync --example bench -- 5   # 5 repeats
```

| File | Checks |
|---|---|
| `tests/behaviour.rs` | The main rules apps rely on: merging, access, refused edits, app updates, restores |
| `tests/versions.rs` | Hub and apps with different tables, columns and settings |
| `tests/hook.rs` | Checking and following edits in Rust |
| `tests/pages.rs` | Large syncs, recent rows only, paused tables |
| `tests/safety.rs` | Forged and damaged messages |
| `tests/random.rs` | Random work on 4 devices with lost messages, restarts, wrong clocks and different versions |
| `tests/kill.rs` | Really kills the app while it syncs |

For more random runs, start several processes with different seeds:

```sh
SEED=7 RUNS=6000 THREADS=1 cargo test --release -p db-sync --test random -- --nocapture
```

A failing run is shortened to the steps that matter and printed.

The examples in this README are tested as well. SQLite is built in by default; turn off the `bundled` feature to use the system's own.
