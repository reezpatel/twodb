# @twodb/kinetic-ui

The screens of Kinetic: workflows, the editor, runs, approvals, credentials. They are a plugin of the [hub](../twodb-hub/README.md#a-plugin-inside-the-hub), at `/w/<workspace>/kinetic`. Besides `src/hub`, they know only the [`Host`](src/host.ts), never the browser.

| Folder | What |
|---|---|
| `src/hub` | Registers them, and what they need from a browser |
| `src/pages` | Everything besides the canvas |
| `src/editor` | The canvas with the settings of each step, trying, publishing, versions |
| `src/run` | One run on the canvas of its version |
| `src/lib` | Without React, with tests: changing a graph, undo, suggestions, saving |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **The draft is saved by itself**, one request at a time. If somebody else has changed it meanwhile, the user chooses which one stays.
- **Paths in the code begin with `/`.** `useNavigate`, `Link` and `Navigate` of `src/parts/nav.tsx` put the address of the plugin in front; do not take those of the router.
- **Looks come from [blocks](../../blocks/README.md).** There are no styles here. New designs are tried in the [particle](../../blocks/particles/README.md) first.
