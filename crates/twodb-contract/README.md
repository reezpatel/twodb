# twodb-contract

Describes what a plugin offers: methods, jobs, events, synced tables, errors. Nothing in here runs anything.

A contract is a small crate, `contracts/<id>-api`. Other plugins and the apps depend on it, never on the plugin itself.

```rust
use twodb_contract::prelude::*;

contract!("example", methods = [CreateItem]);

#[method("example.create", public)] // internal unless marked public
pub struct CreateItem {
    pub title: String,
}
impl Returns for CreateItem {
    type Output = Item;
    type Error = ExampleError;
}

#[data] // for types inside a request or reply
pub struct Item {
    pub id: Id<Item>,
    pub title: String,
}

#[contract_error]
pub enum ExampleError {
    /// The title is empty.
    TitleEmpty,
    /// The title is too long.
    TitleTooLong { most: u32 },
}
```

## Methods

The struct is the request itself, so there is no separate parameter type.

| Setting | Meaning |
|---|---|
| `public` | Apps, scripts and API keys can call it. Without it, only other plugins can |
| `allow_system` | May be called when there is no user, e.g. by a scheduled job |
| `stream` | Gives back many pieces, see [below](#many-pieces) |
| `interactive_only` | Only a signed-in person can call it. API keys, jobs and AI get `interactive_only` as error |
| `only = "workspace_owner"` | The same, and the person must own the workspace. Otherwise `forbidden` |
| `only = "super_admin"` | The same for a super admin, who must have signed in within the last 10 minutes |
| `spaces = "none"` | `none`, `single` or `multi`. Replaces the plugin's own setting for this method |
| `tool = "read"` | It changes nothing, so an AI may call it again after a crash. Without this, it counts as changing something |
| `tool = false` | No AI can call it, e.g. because it starts programs |

- **An AI finds methods by themselves:** each public one that gives one result, unless closed above. The comment above the struct is what it reads, so say there what the method does.
- The name starts with the plugin's id. Every method must be listed in `contract!`. Both are checked while compiling.
- The last three look at who started the chain of calls, so calling through another plugin does not get around them. Each use of an `only` or `interactive_only` method is logged.
- User, workspace and spaces are not part of the request. They follow every call by themselves, see [Scope](#scope-and-caller).

### Many pieces

A method with `stream` sends its result piece by piece, e.g. the text of an AI while it is written. It has `Streams` instead of `Returns`:

```rust
use twodb_contract::prelude::*;

contract!("example", methods = [Write]);

#[method("example.write", public, stream)]
pub struct Write {
    pub about: String,
}
impl Streams for Write {
    type Item = String; // one piece
    type Error = Error;
}
```

An error can come at the start or after some pieces. It is always the last thing.

## Jobs and events

```rust
use twodb_contract::prelude::*;

contract!("example", jobs = [IndexItem], events = [ItemCreated]);

#[job("example.index", retry = 5, minutes = 10)] // these are the defaults
pub struct IndexItem {
    pub id: String,
}

#[event("example.created")]
pub struct ItemCreated {
    pub id: String,
}
```

| | Job | Event |
|---|---|---|
| Says | "Do this" | "This happened" |
| Who sends it | This plugin, and those that have the contract in `requires` | Only this plugin |
| Who gets it | Only this plugin | Every plugin that registered for it |

- **A job or a method?** A job runs later and is tried again until it works. It gives nothing back. If the caller needs an answer, use a method.
- Apps, scripts and API keys cannot send either. They call a method.
- **Put ids in them, not private content:** every plugin that listens gets an event.
- They can wait for a long time, also while the server is updated. So a job or event may only get new **optional** fields. For anything else, use a new name.
- `retry` is how often a job is tried again, `minutes` how long one try may take.
- `agent` is for a job that mostly waits for an AI model. Any number of them runs at the same time, and they take no place from other jobs.

The kernel has events too, see [`kernel`](src/kernel.rs): `SpaceCreated`, `SpaceRenamed`, `SpaceDeleting`, `SpaceDeleted`, `MemberAdded` and `MemberRemoved`.

## Tables

```rust
use twodb_contract::prelude::*;

contract!("example", tables = [ItemRow]);

#[table(sync, spaces, visible = "owner", owner = "user_id")]
pub struct ItemRow {
    pub id: Id<ItemRow>,
    pub user_id: UserId,
    pub title: String,
    #[merge(sum)]
    pub views: i64,
}
```

In the database this is `example__item`. A synced table belongs in the contract and must be listed in `contract!`, because apps need it too. A table without `sync` stays on the server and belongs in the plugin.

A retired non-id, last-write-wins field can be marked `#[storage]`. It stays in the additive db-sync wire/storage schema so old device databases keep working, but it is omitted from the Rust struct, typed queries, JSON and generated API schemas. This is for genuinely unused fields, not hiding data that is still read or written.

| Setting | Meaning |
|---|---|
| `visible` | **Required.** Who can see the rows, see below |
| `owner = "user_id"` | The column with the user a row belongs to |
| `sync` | Apps have it offline |
| `window = "created_at, 90 days"` | Apps keep only rows from this time on; the server keeps all. For synced tables without a parent |
| `index = "user_id, done, made_at"` | Makes finding rows by several columns fast, and sorting by the last one: `user_id` and `done` are given, the newest first. Can be repeated |
| `spaces` | Rows are in one or more spaces. The links are in a second table, `example__item__space` |

| `visible = ".."` | Who sees a row |
|---|---|
| `workspace` | Every member |
| `owner` | Only the user in the owner column |
| `members(ChatMemberRow, chat_id)` | Users who have a row in the member table for the same `chat_id` |
| `parent(ItemRow, item_id)` | Whoever sees the parent. The row is deleted with it, and is in the same spaces |
| `server` | Nobody; only the plugin's own code. Not for synced tables |

**Spaces protect nothing.** They only filter what is shown. A device keeps all rows its user may see, in every space.

| Column | Meaning |
|---|---|
| `id` | The id of the row, always `Id<..>` |
| `#[id]` | Marks 2 or 3 columns that are the id together, e.g. chat and user. They may also be `String` |
| `#[index]` | Makes searching by this column fast. Columns in `owner`, `parent` and `members` have one already |
| `#[merge(max)]`, `#[merge(sum)]` | For offline edits of an `i64`: the highest value wins, or all changes are added up. Otherwise the last edit wins |

- Types: `String`, `bool`, `i64`, `i32`, `u32`, `f64`, `Vec<u8>`, `Id<..>`, `FileId`, `Option` of these, and `Json<..>` for `#[data]` types.
- `FileId` is a file that belongs to this row, see [files](../twodb-sdk/README.md#files). Whoever sees the row can open it.
- An index can be added, changed or removed at any time. It is made when the workspace is opened, and apps do not notice.
- For tags, members and reactions, use a small table with a row each. Two offline edits of one `Json` column are not combined.
- A member table has the user as `owner`, and both columns as `#[id]`.
- A synced parent has no parent itself, and the child has the parent's id as an `#[id]`. `db-sync` needs this.

## Errors

`#[contract_error]` gives each variant a fixed code and uses its comment as the message:

| Variant | Code | Data |
|---|---|---|
| `TitleEmpty` | `example.title_empty` | - |
| `TitleTooLong { most: 20 }` | `example.title_too_long` | `{"most": 20}` |

- It also adds a variant `Other`, so `?` works on every call. An error of another plugin keeps its own code on the way through.
- A plugin can match on the exact error of another one: `Err(CallError::Method(ExampleError::TitleEmpty))`.
- A contract without errors of its own uses `twodb_contract::Error`.
- `Error::internal(..)` is for things the caller can do nothing about. Only the log gets the reason.

## Ids

Every id is a [ULID](https://github.com/ulid/spec): 26 characters, e.g. `01K8Z3N5QW7V2M4T6R8Y0B1CDE`. The first part is the creation time and the rest is random, so any device can create one offline.

| Need | Use |
|---|---|
| Normal id | `Id::new()`. Ids made by one process are in order |
| The same input must give the same id, e.g. one chat per pair of users | `Id::derived("cord.direct", key)` |

- `Id<T>` keeps ids of different things apart: a `UserId` cannot be passed where a `SpaceId` is expected.
- An id is **not a secret** and gives no access. It also shows when it was created.
- Sorting by id is only roughly by time, because the clocks of devices differ.
- Lowercase is accepted and converted. Anything else that is not a ULID is refused.
- Ids of other services, file hashes, and numbers for people such as `TT-42` are not ULIDs. Keep them in columns of their own.

## Scope and caller

`Scope` says where a call happens and for whom: workspace, user, selected spaces and a trace id for the log. `Principal` says who made it: a user, an API key, an agent, another plugin or the server. The kernel fills in both, so a plugin can trust them.

- **Workspace:** fully separate, with its own database.
- **Space:** a label inside a workspace, such as "Work". Spaces have no permissions and are not nested.

## Changing a contract

The version of the crate is the version of the contract.

- New methods and new optional fields: minor version.
- Synced tables: add tables and columns only. Never remove, rename or change them, because old apps still use them.
- Anything that breaks callers: major version. Better, add a new method such as `example.create.v2`.
