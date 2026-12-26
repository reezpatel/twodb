# layers

The plugin on the server. [`layers-core`](../core/README.md) turns the data of a diagram into a drawing; this saves it, keeps what was before, and tells open windows. The methods are in [`layers-api`](../../../contracts/layers-api/README.md).

| File | Does |
|---|---|
| `boards` | Boards: list, search, create, change, delete, read |
| `diagrams` | One diagram: put, get, move, delete |
| `changes` | The list of changes, undo and redo |
| `comments` | What people want to have changed, with answers |
| `look` | The guide, icons, text and pictures for agents |
| `live` | News, and who has a board open |
| `upkeep` | Removes changes after 30 days |

- **Drawing takes time, so it happens before the transaction.** If the diagram was changed meanwhile, all of it is done again with the new data. So two agents at once lose nothing.
- The id of a diagram comes from its board and its key. One that was deleted and made again is the same, with the same changes.
- The changes of a diagram are like the undo of an editor. Each row has the state on its other side: before it, or after it if it is undone. Undo and redo swap that with the present one. A new change removes those that are undone.
- Changes with the same `request` are undone together, in one transaction, or not at all.
- Drawings are saved with roles instead of colors, so another theme needs no new drawing. One that is saved stays as it is after an update of `layers-core`, until the diagram is changed.
