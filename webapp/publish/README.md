# Publish website

Compatibility entry at `/publish`. It forwards old links to the real Publish plugin inside the hub at `/w/:workspace/publish`. Product screens and API DTOs live in `webapp/publish-ui`; the hub owns the ribbon and workspace selection.

## Development

```sh
pnpm --dir publish dev
# http://localhost:5182/publish
```

Set `TWODB_SERVER` if the hub is not at `http://localhost:4000`. Sign in through the hub normally. Publish inside the hub uses `webHost`, the cookie-backed ordinary `/api/rpc` connection, and direct signed object uploads. This compatibility entry only reads the account to choose the workspace.

The production entry always uses the signed-in hub. The isolated test fixture in `../publish-ui/test` supplies deterministic data and does not enable a mock mode in the shipped app.

## Build

```sh
pnpm --dir publish check
pnpm --dir publish build
```

The base is `/publish/`; Vite listens on 5182. All spaces of the open workspace are loaded by `PublishHub`. Each individual site operation retains its explicit `space` query parameter.

See `../publish-ui/README.md` for the complete route table, deployment pipeline and backend DTO assumptions.
