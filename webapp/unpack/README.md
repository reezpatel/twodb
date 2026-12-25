# Unpack web

Vite entry for the online inventory client at `/unpack`, built from `@twodb/unpack-ui`, `@twodb/app-kit` and `@twodb/blocks`.

```sh
pnpm --filter unpack dev
pnpm --filter unpack check
pnpm --filter unpack build
```

The dev server uses port 5178 and proxies non-`/unpack` requests to `TWODB_SERVER` (default `http://localhost:4000`). Start TwoDB with `TWODB_PUBLIC_URL=http://localhost:5178` and sign in through the hub there.

Deployment registration in the server, root build script, Dockerfile and release configuration is intentionally outside this package's ownership. The web entry uses the generated Unpack methods through the existing app-kit Host; the plan/contract difference is documented in `webapp/unpack-ui/README.md`.
