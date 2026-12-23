# twodb — landing site

Marketing site for twodb (`/`, `/features`, `/features/<slug>`). React + Vite + react-router, styled only with
`@twodb/blocks` marketing primitives (`Section`, `SectionHeading`, `AppTile`, `Hairline`, `Placeholder`, …).

- `src/data/apps.ts` — the eighteen apps; every feature page is generated from this.
- `src/data/links.ts` — external URLs (GitHub, docs, contact). Update when the real ones exist.
- Images are `Placeholder` blocks until real screenshots are available.

```sh
pnpm --filter @twodb/site-landing dev      # http://localhost:6530
pnpm --filter @twodb/site-landing build    # dist/
```

Component stories: `pnpm storybook` → _Blocks / Marketing_.
