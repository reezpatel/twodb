# Particles

The screens of whole plugins, made from Blocks with made-up data. A designer can look at every screen and state here and change it, without a server. **The plugins do not use them:** once a screen is right, the plugin is changed to match.

Open them in the docs: `pnpm blocks`, then <http://localhost:5174/#tworouter>. Each screen has its own address, such as `#tworouter/connections/openai?dialog=edit`.

| Particle | Stands for |
|---|---|
| `tworouter` | `webapp/tworouter-ui`, inside the ribbon of the hub, which is not shown here |
| `decode` | `webapp/decode-ui` with `webapp/agent-chat`: sessions, the chat, its tools at the right, archive and settings |
| `publish` | `webapp/publish-ui`: websites, deployment, immutable releases, previews, configuration, domains, usage, and settings |
| `keeper` | `webapp/keeper-ui`: private bookmarks, boards, pin and bookmark details, members, recovery, Chrome sync, import/export, and settings |

Open Publish at <http://localhost:5174/#publish>, or one state directly, such as <http://localhost:5174/#publish/sites/acme/deploy?state=review>.

Open Keeper at <http://localhost:5174/#keeper>, or a route such as <http://localhost:5174/#keeper/boards/board-product?dialog=section>. Its 78 screens cover every production route, Quick Add and secondary dialogs, as well as loading, empty, failed, and recovery states.

A particle shows the whole plugin with its own menu. **The hub is not part of it**, nor the thin bar with the icons of all apps that it will show beside each plugin. The workspace is chosen in the hub too, so a particle has no picker for it. `parts` has what particles share, such as messages and loading.

## Change a screen

- Each page has the name of the one in the plugin, so the two can be compared.
- Use components of Blocks only. If something is missing, add it there, or add a variant.
- The data is in `mock.ts`. Reports are summed up from the same few numbers, so that they agree.
- Buttons that would change something say that it is a mock.

## Add a particle

1. A folder with the id of the plugin, which exports a `Particle`: its screens and a `View` that shows a path.
2. Add it to `index.ts`, and its id to `ParticleId` in `docs/src/catalog.ts`.

Every state that somebody has to review gets a path in `screens`: empty, loading, failed, and each dialog.
