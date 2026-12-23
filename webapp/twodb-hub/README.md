# twodb-hub

The website of a TwoDB server. People sign in here, for the hub itself or for an app, and manage their workspaces, account and server. What plugins show is in the apps, not here.

| Page | For |
|---|---|
| `/sign-in` | Everybody: passkey, login provider, recovery code, invite. Also opened by apps |
| `/workspaces` | The first page: all workspaces of the user, their spaces, adding and inviting people |
| `/w/<workspace>/..` | Spaces, members and invites, API keys, settings |
| `/account` | Name, ways to sign in, recovery codes, devices |
| `/admin/..` | Super admins: users, workspaces, plugins, log |

## Work on it

```sh
pnpm install
TWODB_PUBLIC_URL=http://localhost:5173 cargo run -p twodb-server -- --env .env   # the server
pnpm --filter twodb-hub dev                                                      # http://localhost:5173
```

`pnpm build` writes `dist`. A release build of `twodb-server` takes it into the program, so **build the hub first**; a debug build reads the folder.

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- `src/api/kernel.ts` is generated: `UPDATE=1 cargo test -p twodb-server --test types`.
- The server checks every right again. Hiding a button is only for the user.
- Read with `useRead`, change with `useAction`, or `useQuickAction` for a button without a dialog. A change that the server wants confirmed asks the user by itself.

It is tested in a real browser by `crates/twodb-server/tests/hub.rs`.
