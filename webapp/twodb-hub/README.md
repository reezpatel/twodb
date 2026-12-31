# twodb-hub

The website of a TwoDB server. People sign in here, for the hub itself or for an app, and manage their workspaces, account and server. A thin ribbon shows the icons of all installed plugins. Those that are registered here open beside it, such as TwoRouter; the others are websites of their own.

The hub is **one page**: `/` shows a hatched card for every app of the open workspace. There is no menu beside it. The user icon at the bottom of the ribbon opens one menu: the workspaces (choosing one keeps you on the page and shows its apps), **Workspace settings**, **Settings**, and **Sign out**. **Workspace settings** opens the **Workspace dialog**: the open workspace with Spaces, Members, API keys and its settings at the left. **Settings** opens the **Settings dialog**: the account, and for super admins the server's Users, Workspaces, Plugins and Log. Both open over whatever is open, also beside an app. Their sidenav is state, not addresses: closing them shows what was under them, and the browser's back goes to what was before the hub. The old addresses (`/settings/…`, `/workspaces/…`, `/w/<id>/<page>`, `/account`, `/admin/…`) lead to the Home with that page open, once, in its dialog.

| Address | What |
|---|---|
| `/sign-in` | Everybody: passkey, login provider, recovery code, invite. Also opened by apps |
| `/` | The Home: a card for every app in the open workspace |
| `/w/<workspace>/<plugin>/..` | A plugin inside the hub, such as [TwoRouter](../tworouter-ui/README.md). What follows is up to the plugin. Hidden while it is switched off |
| `/w/<workspace>/dispatch` | Machines: which are online, and what runs there |
| `/settings/..`, `/workspaces/..`, `/w/<workspace>/<page>`, `/account`, `/admin/..` | Old addresses. They lead to the Home with that page of the Settings dialog open, once |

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
- Every app is listed in `src/parts/places.tsx`: the ribbon and the cards of the Home come from there. A plugin with a website of its own gets an entry in `apps`.
- Which workspace is open is the ribbon's: the one in the address, else the one chosen in the menu (kept per account in this browser), else the default one. The pages of the hub read it with `useHereId`, and `useHere` where `kernel.me` is needed.
- The server checks every right again. Hiding a button is only for the user.
- Read with `useRead`, change with `useAction`, or `useQuickAction` for a button without a dialog. A change that the server wants confirmed asks the user by itself.

It is tested in a real browser by `crates/twodb-server/tests/hub.rs`.
