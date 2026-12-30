# twodb-hub

The website of a TwoDB server. People sign in here, for the hub itself or for an app, and manage their workspaces, account and server. A thin ribbon shows the icons of all installed plugins. Those that are registered here open beside it, such as TwoRouter; the others are websites of their own. Its first icon and the menu's **Your workspaces** open the Workspaces dialog; the user icon at the bottom opens one menu with the workspaces, personal settings, server settings and sign out.

| Page | For |
|---|---|
| `/sign-in` | Everybody: passkey, login provider, recovery code, invite. Also opened by apps |
| `/workspaces/<workspace>/<page>` | The first page: the **Workspaces** dialog on the open workspace, with Spaces, Members, API keys and its Settings at the left. One workspace at a time; another one is chosen in the menu of the user icon |
| `/workspaces` | Without a workspace: the list, and making the first one |
| `/settings/account` | The **Settings** dialog: the account, and for super admins Users, Workspaces, Plugins and Log (`/settings/<page>`) |
| `/w/<workspace>` | Inside a workspace: a card for every app |
| `/w/<workspace>/..` | Spaces, members and invites, API keys, settings, machines |
| `/w/<workspace>/<plugin>/..` | A plugin inside the hub, such as [TwoRouter](../tworouter-ui/README.md). What follows is up to the plugin. Hidden while it is switched off |
| `/account` | Name, ways to sign in, recovery codes, devices |
| `/admin/..` | Super admins: users, workspaces, plugins, log |

## Work on it

```sh
pnpm install
TWODB_PUBLIC_URL=http://localhost:5173 cargo run -p twodb-server -- --env .env   # the server
pnpm --filter twodb-hub dev                                                      # http://localhost:5173
```

`pnpm build` writes `dist`. A release build of `twodb-server` takes it into the program, so **build the hub first**; a debug build reads the folder.

## A plugin inside the hub

The hub uses [react-pluggable](https://github.com/GeekyAnts/react-pluggable). A plugin registers one component as `main:content:<id>`, and the hub shows it when its icon is pressed:

```tsx
// webapp/<id>-ui/src/index.tsx
export const tworouter = hubPlugin({ id: "tworouter", label: "TwoRouter", about: "..", icon: <Route />, content: lazy(() => import("./TwoRouter.tsx")) });
```

Then add it to `src/parts/plugins.ts`; if it is in the list of `src/parts/places.tsx`, take it out there. The component gets `ContentProps`:

| Prop | What |
|---|---|
| `workspace` | The id of the open workspace. When it changes, the screens begin anew |
| `me` | Who is signed in, and what they are in this workspace |
| `base` | What all its addresses begin with, `/w/<workspace>/<id>`. Routes, menu, header and title are up to the plugin |
| `keysPage` | Where the user makes API keys |

Around it are a router, a `QueryClientProvider` of its own and a place for messages. If it breaks, the ribbon still works.

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- `src/api/kernel.ts` and those of plugins are generated: `UPDATE=1 cargo test -p twodb-server --test types`.
- Every page is listed in `src/parts/places.tsx`. The menu, the first page of a workspace, the list of workspaces and the way at the top all come from there. A plugin with a website of its own gets an entry in `apps`.
- The server checks every right again. Hiding a button is only for the user.
- Read with `useRead`, change with `useAction`, or `useQuickAction` for a button without a dialog. A change that the server wants confirmed asks the user by itself.

It is tested in a real browser by `crates/twodb-server/tests/hub.rs`.
