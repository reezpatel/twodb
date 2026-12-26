# Publish website

Standalone online React website at `/publish`. This package only bootstraps `@twodb/publish-ui` with app-kit authentication, workspace and multi-space controls; product screens and API DTOs live in `webapp/publish-ui`.

## Development

```sh
pnpm --dir publish dev
# http://localhost:5182/publish
```

Set `TWODB_SERVER` if the hub is not at `http://localhost:4000`. Sign in through the hub normally. Production always uses `webHost`, the cookie-backed ordinary `/api/rpc` connection, and direct signed object uploads.

For screen development against rich stateful fake data, use `http://localhost:5182/publish?mock=1`. The mock branch is guarded by `import.meta.env.DEV` and cannot be enabled in a production build. It uses memory only.

## Build

```sh
pnpm --dir publish check
pnpm --dir publish build
```

The base is `/publish/`; Vite listens on 5182. The app-kit runtime already implements multi-space selection, but its shared `Website` TypeScript option currently omits `true`; `main.tsx` contains a small local compatibility cast instead of editing shared app-kit files.

See `../publish-ui/README.md` for the complete route table, deployment pipeline and backend DTO assumptions.
