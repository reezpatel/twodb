# Blocks documentation

The local React gallery for `@twodb/blocks`. It imports through the `photons`, `atoms`, `elements`, and `compound` entrypoints and uses the same styles and themes as TwoDB apps.

```sh
pnpm --filter @twodb/blocks-docs dev
```

Open **http://localhost:5174**. Search components from the sidebar, try the live examples, and choose Blocks or Layers themes from the top bar. URLs use hashes, so a component can be linked directly (for example, `/#buttons`, `/#colors`, `/#typography`, `/#theme-preview`, or `/#pins-list`).

```sh
pnpm --filter @twodb/blocks-docs check
pnpm --filter @twodb/blocks-docs build
```

Particles show whole plugins. Choose a screen at the top, and the size of the device beside it. `particle.html` is the page inside that frame; "Open alone" shows it by itself.

The app is documentation only: it is not included in the TwoDB production build. When adding a component, add a live example and a short usage snippet here. Keep component-specific styles in Blocks variants; this app only styles its own documentation shell.

