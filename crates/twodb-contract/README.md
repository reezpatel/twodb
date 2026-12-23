# twodb-contract

Describes what a plugin offers. Nothing in here runs anything.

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
| `spaces = "none"` | `none`, `single` or `multi`. Replaces the plugin's own setting for this method |

- The name starts with the plugin's id. Every method must be listed in `contract!`. Both are checked while compiling.
- User, workspace and spaces are not part of the request. They follow every call by themselves, see [Scope](#scope-and-caller).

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
- Anything that breaks callers: major version. Better, add a new method such as `example.create.v2`.
