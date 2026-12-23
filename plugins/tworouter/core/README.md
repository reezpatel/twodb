# tworouter-core

Talks to AI providers. It knows neither the kernel nor a database, so other programs can use it too.

A `Provider` is put together from parts, and each can be replaced:

| Part | Trait | Built in |
|---|---|---|
| The format of chats | `wire::Wire` | OpenAI, Anthropic, Responses, Cloud Code |
| Headers with the key | `auth::Auth` | Bearer, `x-api-key`, and those of the subscriptions |
| Signing in | `signin::SignIn` | Claude Code, Codex, Antigravity |
| List of models | `models::ListModels` | OpenAI, Anthropic, Cloud Code |
| What is left | `quota::ReadQuota` | One for each provider that tells |

## Add a provider

With the API of OpenAI, it is one line in [`catalog.rs`](src/catalog.rs), or in your own program:

```rust
use tworouter_core::{Provider, Registry, Settings, auth, wire};

let all = Registry::standard(&Settings::default())
    .with(Provider::new("acme", "Acme", "https://api.acme.example/v1"))
    // Another format, and another header for the key.
    .with(Provider::new("other", "Other", "https://other.example").wire(wire::Anthropic::default()).auth(auth::XApiKey));
assert_eq!(all.get("acme").unwrap().label, "Acme");
```

`with` replaces a provider that has the same id. For a new part, implement its trait and pass it the same way. The plugin takes another registry with `tworouter::use_registry`.

## How a chat runs

`ChatRequest` → `Wire::body` → the provider → `Decode::event` → `ChatEvent`s → `Pieces` (streamed) or `Fold` (one reply)

- Providers are always asked for a stream, so each format is read in only one way.
- Options a provider does not know are left out and listed as ignored. A file, recording or video it cannot read is replaced by a note for the model, and listed too.
- For the API of OpenAI, unknown options are passed on.
- A reply that ends too early is an error, never a short answer.

Sizes and prices of models come from [models.dev](https://models.dev) if the provider does not tell them.
