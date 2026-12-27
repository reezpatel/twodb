# @twodb/kinetic-ui

The screens of Kinetic: workflows, the editor, runs, approvals, credentials. They know only the [`Host`](src/host.ts), never the browser.

| Folder | What |
|---|---|
| `src/pages` | Everything besides the canvas |
| `src/editor` | The canvas with the settings of each step, trying, publishing, versions |
| `src/run` | One run on the canvas of its version |
| `src/lib` | Without React, with tests: changing a graph, undo, suggestions, saving |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **The draft is saved by itself**, one request at a time. If somebody else has changed it meanwhile, the user chooses which one stays.
- **Looks come from [blocks](../../blocks/README.md).** There are no styles here.
