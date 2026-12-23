# tworouter-api

What other plugins and the hub can ask of [TwoRouter](../../plugins/tworouter/README.md).

Put `requires = ["tworouter-api@^0.1"]` in your `plugin.toml`. Then, with `body` as for `/v1/chat/completions` of OpenAI:

```rust,ignore
let reply = cx.call(Complete { body }).await?;     // the whole reply
let mut pieces = cx.stream(Chat { body });         // piece by piece
let models = cx.call(AllModels).await?;
```

It is counted for the user your plugin works for, together with the name of the plugin.
