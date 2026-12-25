# twodb-sdk

Everything a plugin needs to do its work. What a plugin *uses* is on `Cx`; what it *offers* is given to the `Registrar`. The crate also contains all of [twodb-contract](../twodb-contract/README.md).

## A small plugin

`plugins/example/plugin.toml`

```toml
id = "example"
version = "0.1.0"

[scope]
spaces = "multi"
```

`plugins/example/server/src/lib.rs`

```rust,ignore
use example_api::*; // its contract
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Example, "../plugin.toml");

impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.method(create);
    }
}

async fn create(cx: Cx<Example>, req: CreateItem) -> Result<Item, ExampleError> {
    if req.title.is_empty() {
        return Err(ExampleError::TitleEmpty);
    }
    info!(user = %cx.user()?, "new item");
    Ok(Item { id: Id::new(), title: req.title })
}
```

The type of the second parameter says which method the function answers.

## The manifest

| Setting | Meaning |
|---|---|
| `id` | Small letters, digits and `-`. The contract crate is called `<id>-api` |
| `version` | Version of the plugin |
| `hosts` | Where it can run: `["server"]` (default), `["desktop"]` or both |
| `requires` | Contracts of other plugins, e.g. `["tasks-api@^1"]` |
| `capabilities` | Features it uses, e.g. `["db", "kv"]` |
| `scope.spaces` | `none`: spaces do not matter. `single` or `multi`: the user must have selected one, or at least one |
| `ui.bundle` | Its screens, if it has any in the TwoDB app |

`plugin!` reads the manifest while compiling. In tests it can be written in place: `plugin!(Example, inline = "id = 'example' ..")`.

### Capabilities

The server has all of them.

| Also on the desktop | Only on the server |
|---|---|
| `blob`, `bus`, `db`, `fs.workdir`, `http.fetch`, `kv`, `kv.encrypted`, `queue`, `realtime`, `sandbox.worker`, `scheduler`, `workers` | `blob.bucket`, `domains`, `fs.mount`, `http.api`, `http.inbound`, `http.public`, `kv.server`, `net.connect`, `push`, `rtc` |

The names are fixed and checked, but the features behind them are still being built.

## What `cx` can do

| Need | Use |
|---|---|
| The user this is done for | `cx.user()?`, an error if the server started the work by itself |
| Who made the call | `cx.caller()`, in a transaction, check or `on_change` also `tx.caller()`: a user, an API key, another plugin, .. |
| Workspace, spaces, trace id | `cx.scope()` |
| Call a method of this plugin, or of one in `requires` | `cx.call(CreateItem { title }).await?` |
| Call a method with `stream` | `let mut all = cx.stream(Write { about });`, then `while let Some(piece) = all.next().await { show(piece?); }` |
| Tell apps that are open what happened | `tx.tell(users, news)`, see [live updates](#live-updates) |
| Answer one | `r.stream(write)` with `async fn write(cx: Cx<Example>, req: Write, mut out: Out<String>) -> Result<()>`, and `out.send(piece).await?` for each piece |
| Call a method that takes only one space | `cx.in_spaces(&[space])?.call(..)`. Spaces the user did not select are refused |
| Write to the log | `debug!`, `info!`, `warn!`, `error!` |

User, workspace and spaces follow a call from plugin to plugin.

A method that streams stops when its caller goes away, and waits when its caller is slow. So do not send pieces from inside a transaction.

| Its tables | `cx.db()`, see [Tables](#tables). Needs the capability `db` |
| Work for later | `cx.enqueue(..)`, see [Jobs and events](#jobs-and-events). Needs `queue` |
| Who is in the workspace | `cx.members().await?`, with id and name. In a transaction `tx.members()?` and `tx.is_member(user)?`. For later changes, react to `kernel::MemberAdded` and `MemberRemoved` |
| Reach users whose app is closed | `cx.push(user, Push::new(&note)).await?`, see [Notifications](#notifications). Needs `push` |
| Tell other plugins | `cx.emit(..)`. Needs `bus` |
| Files | `cx.files()`, see [Files](#files). Needs `blob` |
| Settings and other small values | `cx.kv()`, see [Key-value stores](#key-value-stores). Needs `kv` |
| Passwords, tokens, API keys | `cx.encrypted_kv()`. Needs `kv.encrypted` |
| Ask other servers | `cx.http()`, see [twodb-http](../twodb-http/README.md). Needs `http.fetch` |
| Talk to servers that are not HTTP, e.g. for mail | `cx.connect()`, see [twodb-http](../twodb-http/README.md). Needs `net.connect` |
| Offer an API that programs expect | `r.http_api(answer)` with `async fn answer(cx: Cx<Example>, r: HttpRequest) -> HttpReply`. It gets everything below `/api/x/<plugin>/`, with a key of the workspace. Needs `http.api` |
| Values for the whole server | `cx.server_kv()`, see [below](#values-for-the-whole-server). Needs `kv.server` |

## Tables

```rust,ignore
let db = cx.db();
db.insert(&item).await?;
let item: Option<ItemRow> = db.get(id).await?;
db.edit(id, |item: &mut ItemRow| item.title = "New".into()).await?;
db.delete::<ItemRow>(id).await?;

let newest = db
    .all(ItemRow::query().filter(ItemRow::VIEWS.gt(5)).order(ItemRow::ID.desc()).limit(20))
    .await?;

// Several changes that belong together: all are saved, or none.
db.tx(move |tx| {
    tx.insert(&item)?;
    tx.insert(&part)
})
.await?;
```

| Condition | |
|---|---|
| `eq`, `ne`, `lt`, `le`, `gt`, `ge`, `is_in` | Compare a column with a value |
| `ItemRow::CHANGED_AT.gt_column(ItemRow::SEEN_AT)` | Compares two columns of the same row and type. Also `ge_`, `lt_`, `le_`, `eq_` and `ne_column` |
| `is_null()`, `is_not_null()` | For `Option` columns |
| `starts_with("inv")` | For text. Capitals make no difference for the letters A to Z |
| `a.and(b)`, `a.or(b)` | Join them. `.filter(..)` twice means both |

How to describe a table is in [twodb-contract](../twodb-contract/README.md#tables).

**Only what the user may see.** Every function follows the table's `visible` setting:

- Rows the user may not see look as if they did not exist: they are missing from lists, and changing one gives `not_found`.
- A user cannot add a row in the name of someone else, or give one away (`forbidden`).
- Whoever may see a row may also change it. A [check](#checks) can be stricter.
- Without a user, only `workspace` tables can be used. Others give `user_required`.
- `db.unfiltered("store new mail")` uses all rows and skips the checks, for the server's own work. The reason goes to the log.

**Spaces:** lists show rows in any of the selected spaces, or in all with `.all_spaces()`. `get` finds a row in every space. New rows go into the selected spaces, or into those given to `tx.insert_in`. `tx.set_spaces` moves a row. A method with `spaces = "none"` sees all spaces, and adds rows with `insert_in`.

**Only one transaction runs at a time per workspace,** so do nothing slow in `tx`. That is why it takes an ordinary closure without `await`.

### Search

```rust,ignore
// in `register`: which texts are searched. The second table has the same ids.
r.search::<LetterRow>().text(LetterRow::SUBJECT).text(LetterRow::PEOPLE).text(BodyRow::TEXT);

let found = db
    .all(LetterRow::query().search(typed).filter(LetterRow::STARRED.eq(true)).order(LetterRow::AT.desc()).limit(50))
    .await?;
```

`search` takes what a person typed. Any text is fine and never an error.

| Typed | Finds |
|---|---|
| `annual report` | Rows with both words, also in different columns |
| `"annual report"` | The words next to each other |
| `rep*` | Words that start with it, from two letters on |
| `creme` | Also `Crème`. Capitals and accents make no difference |

- It finds only what the user may see, like every other query, and works with `filter`, `order`, `limit`, `skip` and `count`. **Add an `order`**; without one, rows come by id.
- Only for synced tables. Columns are `String`, `Option<String>` or `Json<..>`, of which the texts count.
- Another table must have the same id and the same `visible`, or be a child whose only id is that of the parent. If both have an owner, it must be the same person. The kernel checks the settings at start.
- Triggers follow every change in the same transaction, also from apps that were offline.
- The text is not stored again, only which words are where. With made-up mails this was about two thirds of the size of the text, and syncing 20,000 of them took two to three times as long. Tables without a search are not slower.
- Adding a search or changing its columns reads all rows once, when the workspace is opened. It cannot be used meanwhile.
- Chinese, Japanese and Thai are written without spaces, so only the start of a run of text is found. At most 20 words count.

### Tables that stay on the server

```rust,ignore
#[table(visible = "server")]
struct ImportRow { id: Id<ImportRow>, file: String }

r.table::<ImportRow>(); // in `register`
```

New tables and columns are added by themselves. New columns are empty or 0 in old rows. Any other change needs a migration: `r.migration("ALTER TABLE ..")`. Each runs once per workspace, in the order they are registered. Never change or remove one, and never use them for synced tables.

### Checks

```rust,ignore
r.check(|tx: &Tx<Example>, change: &Change<ItemRow>| match &change.old {
    Some(old) if old.locked => Err(ExampleError::Locked),
    _ => Ok(()),
});
```

A check refuses changes that `visible` allows. It runs in the same transaction; a refused change is undone. A new row has no `old`, a deleted one no `new`. If only the spaces change, both are the same. Children that are deleted with their parent are not checked.

It also runs for edits that apps made offline, when they arrive. A refused one is undone on the device, and the user can be told why.

### When something changed

```rust,ignore
r.on_change(|tx: &Tx<Example>, change: &Change<ItemRow>| {
    if let (None, Some(new)) = (&change.old, &change.new) {
        tx.enqueue(IndexItem { id: new.id })?;
    }
    Ok::<_, Error>(())
});
```

It runs after an allowed change, by a method or by an app that was offline, in the same transaction. Use it to give a new row its number or to start a job. What it writes is not checked and does not call it again. An error undoes the change.

If a check or `on_change` crashes or has an internal error during a sync, the tables of this plugin wait for this user and are tried again after 10 minutes. Everything else syncs.

### Old apps

`r.minimum_app("2.0.0")`: the plugin's tables wait in apps with an older contract until the app is updated. Unsent edits are kept. Raise it before removing a column or table.

## Jobs and events

```rust,ignore
cx.db().tx(move |tx| {
    tx.insert(&item)?;
    tx.enqueue(IndexItem { id: item.id })?;             // do this later
    tx.emit_about(ItemCreated { id: item.id }, &item)   // tell the others
}).await?;

// in `register`
r.job(index);     // async fn index(cx: Cx<Example>, job: IndexItem) -> Result<()>
r.on(created);    // async fn created(cx: Cx<Example>, event: ItemCreated) -> Result<()>
```

They are saved together with the other changes: either all of it happens, or nothing. `cx.enqueue` and `cx.emit` do the same without a transaction.

**A job may run twice**, e.g. if the server stops right after it is done. Doing it again must do no harm.

| Need | Use |
|---|---|
| Not now | `IndexItem { id }.after(Duration::from_secs(60))` |
| Never two at the same time | `.key("account/1")`. If one fails, later ones with this key wait for it |
| Not again if it is already waiting | `.once("item/1")` |
| After everything else | `.low_priority()` |

- **If it fails or crashes**, it is tried again after 10 seconds, 1 minute, 10 minutes, 1 hour and 6 hours. Then it is given up and kept for 30 days. The other listeners of an event do not notice.
- **It runs for the same user and spaces.** If the user has left the workspace, a job is given up; an event arrives without a user.
- `cx.caller()` says which plugin asked for the job. Do not assume it was your own: check in the job what has to be checked.

### Events about private rows

Everybody who listens gets the event, also if its user may not see the row. Before doing something for **another** user, ask:

```rust,ignore
if !cx.event_visible_to(workflow.owner).await? {
    return Ok(());
}
```

This works if the event was sent with `emit_about`. Use that for every row that not all members may see.

### When a space is deleted

Rows and files are deleted without your help. For anything else, such as tokens in a key-value store, react to `twodb_sdk::kernel::SpaceDeleting`. The rows are still there then: `ItemRow::query().in_spaces(&[event.space])`, with `unfiltered`. **The rows are only deleted once this has worked.**

## Schedules and workers

```rust,ignore
r.every("sync", Duration::from_secs(300), sync);   // async fn sync(cx: Cx<Example>) -> Result<()>
r.cron("report", "0 9 * * MON", report);            // Mondays at 9:00, in the time zone of the server
r.worker("watch", watch);                           // runs all the time
```

- Each runs once in **every workspace**, without a user. Use `cx.db().unfiltered("..")` for private rows.
- **Schedules** need `scheduler`. One never runs twice at the same time. If the server was off, a missed run is made up for once.
- **Workers** need `workers` and are for keeping a connection open. If one fails, it starts again after a pause of 1 second to 5 minutes. If it returns `Ok`, there is nothing to do. `cx.restart_worker("watch")` starts it anew, e.g. after an account was added.

## Key-value stores

```rust,ignore
cx.kv().set("sync/cursor", &cursor).await?;
let cursor: Option<Cursor> = cx.kv().get("sync/cursor").await?;

cx.encrypted_kv().set("account/1", &tokens).await?;
let tokens: Option<Secret<Tokens>> = cx.encrypted_kv().get("account/1").await?;
login(tokens.reveal());
```

- Also `delete(key)` and `list(prefix)`. In a transaction: `tx.kv()` and `tx.encrypted_kv()`.
- Each plugin has its own keys in each workspace. Apps cannot read them, and they are not synced.
- **The stores do not know who may see a value.** A method that shows one must check that itself.
- Any type that can be JSON. Keys up to 256 bytes, values up to 64 KB. For lists that are searched, use a table.
- `Secret` prints as `***`, and a reply cannot contain one.
- Only values are encrypted. Do not put secrets or email addresses in keys.

### Values for the whole server

`cx.server_kv()` and `cx.server_encrypted_kv()` are shared by all workspaces, e.g. for the app registration at Google that every mail account uses.

| Action | Where |
|---|---|
| `get`, `list` | In every method, in every workspace. **So never store data of one workspace here** |
| `set`, `delete` | Only directly in a method with `only = "super_admin"` |
| `claim(name)`, `release(name)`, `claimed_by(name)` | In every method, only in `server_kv()`. For names only one workspace can have, e.g. a website address. Check yourself who may do it |

- `claim` gives `claim.taken` if another workspace has the name. Deleting a workspace releases its names.
- It is another file, so it cannot be part of a transaction. Read before `cx.db().tx(..)`.

## Files

A file belongs to one row: the row has a column of type `FileId` (or `Option<FileId>`). Whoever may see the row may open the file.

```rust,ignore
// 1. The row comes first. An app can also create it offline.
db.insert(&ReceiptRow { id: Id::new(), scan: FileId::new() }).await?;
// 2. A method gives the app a link, and the app sends the file straight to the storage.
let link: UploadLink = cx.files().upload_link(&receipt, receipt.scan, size, "image/png").await?;
// 3. The app calls a second method, which checks that the file has arrived.
cx.files().finish(&receipt, receipt.scan).await?;

let url = cx.files().download_link(&receipt, receipt.scan, "receipt.png").await?;
```

| Need | Use |
|---|---|
| Store a file the server has itself | `save(&row, id, "image/png", bytes)` |
| Read a file of up to 64 MB | `read(&row, id)` |
| Show a small version of an image | `image_link(&row, id, ImageSize::Small)`, 320 pixels, or `Large`, 1600. Not for images wider or higher than 20,000 pixels |
| For all rows, e.g. to store attachments of new mail | `cx.files().unfiltered("reason")` |

- **A file never changes.** To replace it, put a new `FileId` in the row. The old file is deleted.
- **A file is deleted with its row**, no matter who deletes the row or why. The bytes stay in the storage for 30 days, so a backup of the database still has its files. Until then the same `FileId` can be put back in the same row, unless the row was deleted.
- **A `FileId` works in one row and one column only.** Elsewhere it gives `file.not_yours`, also for `unfiltered`. This is why knowing an id is of no use.
- **Synced tables need none of the methods above.** Apps send and fetch their files with the server's own `kernel.file.upload_link`, `kernel.file.finish` and `kernel.file.download_link`, with the same checks.
- Asking for an upload link counts as a change of the row, so [checks](#checks) run.
- Upload links work for 15 minutes, download links for 5.

| Error | Meaning |
|---|---|
| `file.not_uploaded` | It has not arrived, or had another size. Ask for a new link |
| `file.already_uploaded` | Use a new `FileId` |
| `file.too_large` | More than 2 GB, or the server's own limit |
| `file.no_storage` | The server has no storage for files |
| `file.not_an_image` | There is no small version |
| `storage_full` | The workspace has no room left. Everything else keeps working |

Small versions are made from JPEG, PNG, WebP and GIF when they are first needed. They do not contain where a photo was taken; the original still does.

**Not built yet:** keeping uploads on the device until it is online.

## Live updates

For apps that are open now. Needs the capability `realtime`. `T` is any type of the plugin; nothing is saved.

```rust,ignore
db.tx(move |tx| {
    tx.insert(&line)?;
    tx.tell(readers, News::Changed { chat }); // once it is saved; also possible in `on_change`
    Ok(())
}).await?;
cx.tell(readers, News::Typing { chat }); // now, for what is not saved

// in a method with `stream`
let mut news = cx.listen::<News>()?;
loop {
    match news.next().await {
        Heard::News(n) => out.send(n).await?,
        Heard::Missed => out.send(News::LoadAgain).await?,
    }
}
```

- **The plugin says who hears it.** The kernel does not check whether these users may see a row, so name only those who may.
- **Say what to load again, not what is in it.** If one offline edit of several is refused, its news can come anyway.
- News of changes that were not saved are dropped. They come even if the caller has stopped waiting.
- An app that was not listening misses it. So listen first, then read; and after a broken connection read again.
- Telling never waits. 256 news wait for a slow listener; what comes then is left out, and it gets `Heard::Missed` once.
- `cx.listening()` gives the users who listen at the moment.
- It works within one server process, and only within one plugin and workspace.

## Notifications

For apps that are closed. Needs the capability `push`, and a job, because it can take half a minute.

```rust,ignore
let what = Push::new(&Note { title, body, chat }).urgent().replaces(format!("chat/{chat}"));
let browsers = cx.push(reader, what).await?; // 0 if the user has allowed none
```

- **The service worker of the plugin's website gets the JSON** and shows it. It must show something each time, or the browser takes the permission away.
- **The plugin says who gets it.** Whoever left the workspace gets nothing.
- Only the browser can read it. The services of Google, Mozilla and Apple see when it came and how large it is.
- The website asks the user, then calls `kernel.push.key`, `pushManager.subscribe` and `kernel.push.add`, the last one each time it is opened.
- For phones without a browser (Firebase) nothing is built yet.

## Mistakes the compiler finds

| Mistake | Found |
|---|---|
| Calling a plugin that is not in `requires` | While compiling |
| Using a capability that is not declared | While compiling |
| A capability that one of the `hosts` does not have | While compiling |
| Registering a method, or using a table, of another plugin | While compiling |
| A table that does not say who can see it | While compiling |
| Comparing columns of different tables or types, or searching a number | While compiling |
| A search over tables that different people may see | At start |
| Wrong request, reply or kind of id | While compiling |
| A method or job of the contract that is not registered | At start |
| A server table that is needed by another one but not registered | At start |
| A required plugin that is missing or has the wrong version | At start |

```text
error: the plugin `Second` does not require `example_api::Contract`
note: add it to `requires` in plugin.toml, e.g. requires = ["example-api@^1"]
```

Test a plugin with [twodb-sdk-test](../twodb-sdk-test/README.md).
