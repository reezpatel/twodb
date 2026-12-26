# layers-core

Turns the data of a diagram into a drawing: checks it, places it, draws it as SVG or PNG, and says what does not look good. It has neither the kernel nor a network.

```rust
use layers_core::{Paint, draw};

let data = serde_json::json!({ "bars": [{ "key": "may", "name": "May", "value": 12 }, { "key": "june", "name": "June", "value": 19, "important": true }] });
let drawing = draw("bar", &data).unwrap();
assert!(drawing.findings().is_empty());
let svg = drawing.svg("Orders", "Orders by month", "orders", Paint::Roles);
assert!(svg.contains("var(--layers-accent)") && svg.contains("data-part=\"june\""));

let wrong = draw("bar", &serde_json::json!({ "bars": [] })).unwrap_err();
assert_eq!((&*wrong.at, &*wrong.why), ("bars", "At least 1 are needed."));
```

| Module | Does |
|---|---|
| `types` | One file for each type: its data, rules, drawing. `TYPES` has the guide for agents, with a JSON schema and an example |
| `place` | Boxes, groups and arrows with ELK (`elkrs`); rows if that fails or takes over 10 seconds |
| `route` | Ways for arrows between boxes that have their place already |
| `findings` | What does not look good, for every type |
| `scene` | Shapes with roles instead of colors, and SVG |
| `icons` | About 7,400 icons in five sets: `aws`, `azure`, `gcp`, `logo`, `general`. `find("aws/s3")`, `search("azure queue", 10)` |
| `text`, `theme`, `png` | Width of texts without a browser, seven themes, pictures |

- **A new type** needs a file in `types`, a line in `types!`, an example in `examples`, and random data in `tests/draw.rs`.
- **Look at drawings:** `cargo run -p layers-core --example draw -- /tmp/out`. After a change on purpose: `UPDATE=1 cargo test -p layers-core`.
- **Icons** are packed files in the program (1.5 MB), made by `icons/build.mjs`. Those of clouds and products keep their colors and shape, as their owners want it; `general` and black logos get the color of the theme. Who owns them: `icons/README.md`.
- **Traps of `elkrs`:** arrows between boxes of one group come back inside that group, and points are relative to the closest group with both ends. With `NETWORK_SIMPLEX` for `nodePlacement`, arrows between groups become slanted.
- Look, rules and themes follow [diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT, see `LICENSE-diagram-design`). The licenses of the fonts are in `fonts`.
