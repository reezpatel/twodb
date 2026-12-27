# @twodb/tworouter-ui

The screens of [TwoRouter](../../plugins/tworouter/README.md): connections, usage, how to use it. They are a plugin of the [hub](../twodb-hub/README.md#a-plugin-inside-the-hub), which gives them the workspace.

| Folder | What |
|---|---|
| `src/index.tsx` | Registers them. Small, as the hub always loads it |
| `src/TwoRouter.tsx` | Its routes, below `base` |
| `src/pages` | One file for each page |
| `src/parts` | The menu, the dialogs, how amounts and states look |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

- **An open dialog is in the address**, such as `?dialog=add`, so a card can link to it.
- **Looks come from [blocks](../../blocks/README.md).** There are no styles here. New designs are tried in the [particle](../../blocks/particles/README.md) first.
