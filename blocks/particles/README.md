# Particles

The screens of whole plugins, made from Blocks with made-up data. A designer can look at every screen and state here and change it, without a server. **The plugins do not use them:** once a screen is right, the plugin is changed to match.

Open them in the docs: `pnpm blocks`, then <http://localhost:5174/#tworouter>. Each screen has its own address, such as `#tworouter/connections/openai?dialog=edit`.

| Particle | Stands for |
|---|---|
| `tworouter` | `webapp/tworouter-ui`, inside the ribbon of the hub, which is not shown here |
| `decode` | `webapp/decode-ui` with `webapp/agent-chat`: sessions, the chat, its tools at the right, archive and settings |
| `publish` | `webapp/publish-ui`: websites, deployment, immutable releases, previews, configuration, domains, usage, and settings |
| `keeper` | `webapp/keeper-ui`: private bookmarks, boards, pin and bookmark details, members, recovery, Chrome sync, import/export, and settings |
| `fincal` | The planned Fincal app: household accounts and transactions, review, budgets, envelopes, goals, investments, loans, reports and plans. Design only; there is no production plugin yet |
| `tacktick` | `webapp/tacktick-ui`: smart lists, task and todo boards, ticket details, calendar and timeline, habits, notices, search, and settings |
| `layers` | `webapp/layers-ui`: boards of diagrams, the agent chat beside them, texts, comments, changes, sharing, the agent's settings and the guest page. The drawings are from the real renderer |
| `hub` | `webapp/twodb-hub`: the website of a server. One page, the Home, with a hatched card for every app of the open workspace beside the ribbon; there is no menu of the hub's own. The user icon opens one menu: the workspaces, **Workspace settings**, **Settings**, and sign out. The first opens the **Workspace dialog** (the open workspace with spaces, members, API keys and its settings at the left); the second the **Settings dialog** (the account, and the server's pages for super admins). Both open over whatever is open; their sidenav is state, not addresses. Machines and a job are under the workspace. The ribbon with the app icons is shown, but never an app: each has its own particle |
| `folio` | `webapp/folio-ui`: nested pages, the block editor, linked pages and backlinks, database views and records, history, search, trash and exports. Detached while the look is refined |
| `engage` | `webapp/engage-ui`: mail, writing and drafts, calendars, contacts, two-SIM SMS, global search and settings. Detached while the look is refined |
| `kinetic` | `webapp/kinetic-ui`: projects that are each linked to a space, with folders and workflows in one list, the editor with every kind of trigger and step, runs, approvals and credentials. Detached while the look is refined |
| `twodrive` | `webapp/twodrive-ui`: personal and shared drives, browsing, uploads, previews, sharing, public links, archives, trash, storage and approved host mounts. Detached while the look is refined |
| `cord` | `webapp/cord-ui`: direct and group chats, threads, voice messages, files, calls, people, search and settings. Detached while the look is refined |
| `membrain` | `webapp/membrain-ui`: private Nora messenger, thinking inspector, background Niris, Glance interactive surfaces, and settings. Detached while the look is refined |

Open Membrain at <http://localhost:5174/#membrain>, or a state directly, such as <http://localhost:5174/#membrain?show=thinking.t-m5> or <http://localhost:5174/#membrain/glance/sprint-triage>. Unlike the current plugin, Membrain uses one collapsible sidebar (with Nora, active Niris, and pinned Glance surfaces) instead of a second vertical rail beside the hub ribbon, plus a Glance card gallery and push side drawer beside Nora. No production Membrain code is changed by this particle.

Open TwoDrive at <http://localhost:5174/#twodrive>, or a state directly, such as <http://localhost:5174/#twodrive/d/personal/f/projects?dialog=share&item=atlas-brand>. Its screens cover the main file-management flows, administration, public links and loading, empty, failed and offline states. No production TwoDrive code is changed by this particle.

Open Cord at <http://localhost:5174/#cord>, or a state directly, such as <http://localhost:5174/#cord/chat/launch/thread/l5>. One can write, react, quote, answer in threads, make groups and go through a call, but nothing is kept or sent. Unlike in the plugin, the places (Chats, Threads, Calls) are above the list instead of in a rail, which would stand beside the ribbon of the hub. No production Cord code is changed by this particle.

Open Engage at <http://localhost:5174/#engage>, or a state directly, such as <http://localhost:5174/#engage/mail/inbox/launch?write=reply>. Its screens cover every production area, all calendar views, the main dialogs and loading, empty, failed and offline states. No production Engage code is changed by this particle.

Open Kinetic at <http://localhost:5174/#kinetic>, or a state directly, such as <http://localhost:5174/#kinetic/w/support-mail?item=draft>. Its screens cover the settings of all kinds of steps and triggers, publishing, versions, runs in every state, approvals, credentials, and loading, empty, failed and offline states. The canvas really works, but nothing is kept. No production Kinetic code is changed by this particle.

Open Folio at <http://localhost:5174/#folio>, or a state directly, such as <http://localhost:5174/#folio/db/projects/table?row=atlas>. Its screens cover writing, all five database layouts, row details, editing conflicts, page history, search, recovery and exports. No production Folio code is changed by this particle.

Open Tacktick at <http://localhost:5174/#tacktick>, or one state directly, such as <http://localhost:5174/#tacktick/boards/product/columns?ticket=t-checkout>. Its 81 screens cover smart lists, all board views, ticket and habit details, the main dialogs, and loading, empty, failed, and offline states.

Open Publish at <http://localhost:5174/#publish>, or one state directly, such as <http://localhost:5174/#publish/sites/acme/deploy?state=review>.

Open Keeper at <http://localhost:5174/#keeper>, or a route such as <http://localhost:5174/#keeper/boards/board-product?dialog=section>. Its 78 screens cover every production route, Quick Add and secondary dialogs, as well as loading, empty, failed, and recovery states.

A particle shows the whole plugin with its own menu. **The hub is not part of it**, nor the thin bar with the icons of all apps that it will show beside each plugin (the `hub` particle is the one that shows that bar). The workspace is chosen in the hub too, so a particle has no picker for it. `parts` has what particles share, such as messages and loading.

Open Layers at <http://localhost:5174/#layers>, or one state directly, such as <http://localhost:5174/#layers/b/shop?state=question&panel=on>.

Open the hub at <http://localhost:5174/#hub>, or one screen directly, such as <http://localhost:5174/#hub?page=members&dialog=invite>. The hub is one page, the Home with the cards of the apps of the open workspace; the rest is in the menu of the user icon. The Workspace dialog and Settings are state, not an address, so a screen only names the page in the query to open it. Its screens cover sign-in in every situation, the Home, the Workspace dialog, machines and a job, the Settings dialog (the account and the server).

| `unpack` | `webapp/unpack-ui` and `apps/unpack`: dashboard, rich items, nested places, labels and print layouts, scanner workflows, activity, archive and CSV import/export |

Open Unpack at <http://localhost:5174/#unpack>, or a state directly, such as <http://localhost:5174/#unpack/items/resistors?dialog=quantity>. Its screens cover onboarding, editors, nested trees, scanning modes, printing, import errors, and loading, empty, failed, not-found and offline states.

## Change a screen

- Each page has the name of the one in the plugin, so the two can be compared.
- Use components of Blocks only. If something is missing, add it there, or add a variant.
- The data is in `mock.ts`. Reports are summed up from the same few numbers, so that they agree.
- Buttons that would change something say that it is a mock.

## Add a particle

1. A folder with the id of the plugin, which exports a `Particle`: its screens and a `View` that shows a path.
2. Add it to `index.ts`, and its id to `ParticleId` in `docs/src/catalog.ts`.

Every state that somebody has to review gets a path in `screens`: empty, loading, failed, and each dialog.
