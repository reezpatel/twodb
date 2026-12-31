# layers

What the server answers at `/layers`. Layers itself is inside the hub, at `/w/<workspace>/layers`. Here are only:

- the page of a secret link, `/layers/shared`, for people without an account,
- old addresses such as `/layers/b/<board>`, which lead into the hub.

All screens are in [layers-ui](../layers-ui/README.md).

`pnpm --filter layers build`, or `pnpm --filter layers dev` with a server at port 4000, see `vite.config.ts`.
