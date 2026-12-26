# @twodb/engage-ui

All screens of Engage. They know neither the browser nor Tauri: everything comes through the `Host` in [`src/host.ts`](src/host.ts), so the website and the Mac app can use the same ones.

```tsx
<QueryClientProvider client={client}>
  <BrowserRouter basename="/engage">
    <Engage key={ids} host={host} me={me} spaces={spaces} above={menu} links={[]} />
  </BrowserRouter>
</QueryClientProvider>
```

- `host` has to stay the same object while the workspace and the spaces are the same. For others, give another `key`.
- `hasUnsaved()` says whether something was written that is only on this page. Ask before the page goes away. `saveAll()` saves what can be saved.
- For an app: `notice` and `offline` say how the sync goes, `dropToWrite` begins a mail with dropped files, and `tellEngage(..)` does what a menu or a `mailto:` link asks for, also before the screens are there.

| Folder | What |
|---|---|
| `src/mail`, `calendar`, `contacts`, `sms`, `settings` | The screens of each area |
| `src/write` | Writing a mail. A draft is saved 2 seconds after the last key, and when it is closed |
| `src/parts` | What the areas share. Reading, changing, messages and shortcuts come from [app-kit](../app-kit/README.md) |
| `src/lib` | Everything without React, with its tests: addresses, times and zones, repeating events, saving drafts, lists after a change |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- HTML of others is only shown with `HtmlFrame`.
- Changes of conversations are shown at once and taken back if the server refuses. All of them can be undone.
- It keeps nothing outside of memory.

```sh
pnpm --filter @twodb/engage-ui check
node --test "src/**/*.test.ts"
```
