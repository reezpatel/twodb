# folio

The standalone Folio website is a compatibility entry point. Folio itself is a lazy `react-pluggable` plugin of [twodb-hub](../twodb-hub/README.md); its screens and its only-space host are in [folio-ui](../folio-ui/README.md).

## Addresses

`/folio`, `/folio/<space>`, `/folio/<space>/p/<page>`, and their database, history, search, and trash links forward to `/w/<workspace>/folio/<space>/...`. The `workspace` query chooses the workspace when given; otherwise the last standalone workspace, the default workspace, or the first one is used. Other query values and the hash remain on the link.

The space remains in every address. A section identifies only navigation within that space; Folio never combines the content of two spaces.

## Rules

- Nothing of a page is stored by this forwarder. Only the ids of the last workspace, space, and page are in `localStorage`.
- The forwarder asks only for the account so it can choose the workspace. The hub owns the plugin's queries, messages, session handling, and errors.
- The page reaches the server and the file storage through the hub's host, nothing else.

## Work on it

```bash
pnpm --filter folio build
pnpm --filter twodb-hub build
CHROMIUM=$(which chromium) RUSTFS=.. cargo test -p twodb-server --test folio
```

