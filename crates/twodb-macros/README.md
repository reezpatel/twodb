# twodb-macros

The macros of [twodb-contract](../twodb-contract/README.md) and [twodb-sdk](../twodb-sdk/README.md). Use them through those crates.

| Macro | From | Does |
|---|---|---|
| `#[method]` | contract | Makes a struct a request |
| `#[job]`, `#[event]` | contract | Makes a struct a job or an event |
| `#[table]` | contract | Makes a struct the row of a table |
| `#[data]` | contract | For types inside a request or reply |
| `#[contract_error]` | contract | Makes an enum the error type, with a code and message per variant |
| `plugin!` | sdk | Reads `plugin.toml` and creates the plugin's type |

`contract!` is an ordinary macro in `twodb-contract`.

## How undeclared use fails to compile

`plugin!` writes one `impl` per entry of the manifest:

| Manifest | Written |
|---|---|
| `requires` | `impl Requires<example_api::Contract> for Second {}` |
| `capabilities` | `impl Has<capability::Db> for Second {}` |
| `hosts` | `impl RunsOn<host::Server> for Second {}` |

Each function of the SDK asks for the one it needs. If it is missing, the compiler says what to add to `plugin.toml`.

## A new capability

1. Add its name to `CAPABILITIES` in `src/manifest.rs`, and whether the desktop has it.
2. Add its type to `twodb-sdk/src/capability.rs`: `kv.encrypted` becomes `KvEncrypted`.
