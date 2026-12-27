# membrain-core

What Membrain decides without kernel or database.

| File | |
|---|---|
| `surface.rs` | A surface of Glance: which components there are, whether they fit together, its data, and what a control sends |
| `tools.rs` | Finding methods by words, and the lists of what an agent may use |
| `words.rs` | Small things about texts and times |

## Surfaces

They follow [A2UI 1.0](https://a2ui.org/specification/v1.0-a2ui/): a flat list of components with ids, the first one is `root`, `{"@path": "/x"}` takes a value from the data, and a button has an `action.event` with a name. What is different:

- Only the components of [`CATALOG`](src/surface.rs) exist. They are drawn with Blocks, so there is no own style, no HTML, no script and no picture from outside.
- There are no functions, neither in texts nor between agent and app.
- An agent sends complete components with a tool instead of a stream of messages. All of a call is right, or nothing is saved.
- A control can be bound to a method of a plugin. That is saved with the surface, and never comes from the app.
