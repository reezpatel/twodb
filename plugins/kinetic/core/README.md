# kinetic-core

The rules of [Kinetic](../server) without kernel or database.

| Module | |
|---|---|
| `flow` | What comes next in a graph. One level at a time: the workflow itself, or one round of a loop |
| `check` | What is wrong with a graph, for the editor and before publishing |
| `words` | `{{ .. }}`: Jinja, with limits. What is missing is an error, and a field with only one expression keeps its type |
| `times` | Schedules |
| `shape` | Whether a value fits a JSON Schema, as far as the answers of a model need it |

## What comes next

- A step is ready when every line that leads to it is decided and at least one was taken. If none was taken, it is skipped.
- A step without lines begins at once in a loop. In the workflow itself it never runs.
- A line is taken if its `way` is the one the step left by. An ordinary step has none; `if` leaves by `true` or `false`.
- A level is complete when each of its steps is over.

`tests/random.rs` compares this with a slow and simple calculation on random graphs.
