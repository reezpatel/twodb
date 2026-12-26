# Keeper web

Vite entry for the online Keeper client at `/keeper`, built from `@twodb/keeper-ui`, `@twodb/app-kit`, `@twodb/blocks`, and the generated Keeper API types.

```sh
pnpm --filter keeper dev
pnpm --filter keeper check
pnpm --filter keeper build
```

The dev server uses port **5182** and proxies non-`/keeper` requests to `TWODB_SERVER` (default `http://localhost:4000`). Start TwoDB with `TWODB_PUBLIC_URL=http://localhost:5182` and sign in through the hub there.

Production bootstrap always uses `keeperHost`/`keeperData` and never selects the in-memory demo. No Keeper content is stored in browser localStorage, IndexedDB, or a service-worker outbox. Server site registration, root build inclusion, Docker/release configuration, and backend changes are intentionally outside this package's ownership. See `webapp/keeper-ui/README.md` for the full route and method integration contract.
