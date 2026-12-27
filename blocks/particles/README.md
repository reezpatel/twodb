# Particles

The screens of whole plugins, made from Blocks with made-up data. A designer can look at every screen and state here and change it, without a server. **The plugins do not use them:** once a screen is right, the plugin is changed to match.

Open them in the docs: `pnpm blocks`, then <http://localhost:5174/#tworouter>. Each screen has its own address, such as `#tworouter/connections/openai?dialog=edit`.

| Particle | Stands for |
|---|---|
| `tworouter` | `webapp/tworouter-ui`, inside the ribbon of the hub, which is not shown here |
| `decode` | `webapp/decode-ui`: sessions by folder, a session with its tools and plan, a new session, archive, settings |
| `publish` | `webapp/publish-ui`: websites, deployment, immutable releases, previews, configuration, domains, usage, and settings |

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
