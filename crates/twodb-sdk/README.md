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
| `blob`, `bus`, `db`, `fs.workdir`, `http.fetch`, `kv`, `kv.encrypted`, `queue`, `realtime`, `sandbox.worker`, `scheduler`, `workers` | `blob.bucket`, `domains`, `fs.mount`, `http.api`, `http.inbound`, `http.public`, `kv.server`, `push`, `rtc` |

The names are fixed and checked, but the features behind them are still being built.

## What `cx` can do

| Need | Use |
|---|---|
| The user this is done for | `cx.user()?`, an error if the server started the work by itself |
| Who made the call | `cx.caller()`: a user, an API key, another plugin, .. |
| Workspace, spaces, trace id | `cx.scope()` |
| Call a method of this plugin, or of one in `requires` | `cx.call(CreateItem { title }).await?` |
| Call a method that takes only one space | `cx.in_spaces(&[space])?.call(..)`. Spaces the user did not select are refused |
| Write to the log | `debug!`, `info!`, `warn!`, `error!` |

User, workspace and spaces follow a call from plugin to plugin.

## Mistakes the compiler finds

| Mistake | Found |
|---|---|
| Calling a plugin that is not in `requires` | While compiling |
| Using a capability that is not declared | While compiling |
| A capability that one of the `hosts` does not have | While compiling |
| Registering a method of another plugin | While compiling |
| Wrong request, reply or kind of id | While compiling |
| A method of the contract that is not registered | At start |
| A required plugin that is missing or has the wrong version | At start |

```text
error: the plugin `Second` does not require `example_api::Contract`
note: add it to `requires` in plugin.toml, e.g. requires = ["example-api@^1"]
```

Test a plugin with [twodb-sdk-test](../twodb-sdk-test/README.md).
