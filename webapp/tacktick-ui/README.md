# @twodb/tacktick-ui

All screens of Tacktick: boards, tickets, todo lists, habits and notices. They know neither the browser nor Tauri: everything comes through the `Host` in [`src/host.ts`](src/host.ts).

```tsx
<QueryClientProvider client={client}>
  <BrowserRouter basename="/tacktick">
    <Tacktick key={ids} host={host} me={me} spaces={spaces} allSpaces={all} above={menu} links={[]} />
  </BrowserRouter>
</QueryClientProvider>
```

- `host` has to stay the same object while the workspace and the spaces are the same. For others, give another `key`.
- `hasUnsaved()` says whether something was written that is only on this page. Ask before the page goes away.

| Folder | What |
|---|---|
| `src/boards` | Smart lists, a board as list, columns, calendar and timeline, filters, changing many at once |
| `src/ticket` | One ticket with all its parts, beside a list or alone |
| `src/habits`, `settings` | Habits; settings of a board and of the user |
| `src/parts` | Quick-add, menus, reading (`lists.ts`) and changing (`change.ts`) |
| `src/lib` | Everything without React, with its tests |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- Changes of tickets are shown at once and taken back if the server refuses.
- `lib/quick.ts` and `lib/order.ts` do the same as `quick.rs` and `order.rs` in [tacktick-core](../../plugins/tacktick/core/README.md). Quick-add is tested with the same lines, `plugins/tacktick/core/tests/quick.json`.
- Moving a ticket always works without dragging, too.
- Without settings, the server counts days in UTC. So the screens save the time zone of the user when they are opened for the first time.

```sh
pnpm --filter @twodb/tacktick-ui check
pnpm --filter @twodb/tacktick-ui test
```
