# Microfrontend contract and Blocks

## Current implementation status

The browser contract is implemented in `@twodb/plugin-sdk/browser`, and the demo builds `dist/ui.js`. The console validates declared entries, includes them in the artifact digest, serves them through `/plugin-assets/:id/ui.js` and optional `ui.css`, and dynamically mounts `ConsolePluginView` with cleanup on selection change/unmount. Dispatch is the full React/Blocks reference; the Notes list/editor remains built into the console for the demo. These are trusted first-party, same-origin modules—not an untrusted-code sandbox or complete PWA. Passkey/browser behavior has a separate virtual-authenticator Chromium test.

Accordingly, use this chapter in two ways:

1. The **contract** section describes code you can write and unit-test now.
2. **Loader/security** items distinguish the implemented first-party loader from the hardening still required for safe third-party microfrontends.

No remote plugins, remote module federation, hot UI upgrades, browser passkey UI verification, or complete PWA behavior is implied.

## `ConsolePluginView` contract

```ts
import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";

export const View: ConsolePluginView = {
  mount(element, context) {
    // Render into the host-provided element only.
    // Use context.call for domain RPC, never a plugin-owned auth token.
    return () => {
      // Abort requests, unsubscribe, remove listeners/timers, release resources.
      element.replaceChildren();
    };
  },
};

export default View;
```

`ConsolePluginModule` may be either the view object itself or `{ default: view }`. `mount` returns `void` or an unmount cleanup function.

`ConsolePluginContext` currently contains:

| Member                      | Contract                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pluginId`                  | Installed plugin ID selected by the shell.                                                                                                |
| `workspaceId`               | Active workspace selected by the shell.                                                                                                   |
| `spaceIds`                  | Active Space selection. It can be empty; do not index `[0]` without checking.                                                             |
| `userId`                    | Authenticated console user ID supplied by the shell.                                                                                      |
| `call<T>(method, payload?)` | Promise for the domain method's unwrapped value. Generic `T` is compile-time only; validate unknown runtime results before trusting them. |
| `navigate(path)`            | Shell-owned navigation inside the plugin's declared base route. External URLs are rejected.                                               |
| `basePath` / `routePath`    | Optional host base route and current plugin-relative path for deep links and reloads.                                                     |

A manifest may declare `ui.styles` (for example `./dist/ui.css`). The outlet loads and removes the digest-checked stylesheet with the view. React plugins should bundle their runtime dependencies deliberately and call `root.unmount()` during cleanup; see `plugins/dispatch`.

Protocol v1 also supports explicitly declared `protocol.websocketPaths` and `protocol.publicWebsocketPaths`. The console proxies `/api/plugin-ws/:id/...` to the active worker's authenticated private socket. User sockets receive a signed invocation header after session/workspace validation. Public paths are for machine-credential endpoints only; the plugin must authenticate them itself. The SDK closes upgraded sockets on worker shutdown.

The context is not a direct storage/preference/notification API. UI actions call plugin server methods; server handlers use `PluginClient`. This keeps host authorization and tenancy checks in one enforceable path.

### Safe UI behavior

- Derive all requests from current context; never let a payload override authenticated user/workspace identity.
- Guard empty Space selection. The demo guards empty `spaceIds` before accessing `[0]`; retain this validation in reusable UIs.
- Handle rejected `call()` Promises and show stable, non-sensitive errors. Re-enable controls in `finally`.
- Prevent duplicate submissions and abort outstanding work on context change/unmount.
- Return cleanup that removes event listeners, observers, timers, subscriptions, and object URLs. Do not leak global styles or mutate documents outside the mount element.
- Treat RPC results and user strings as untrusted. Prefer DOM `textContent` or framework escaping; never place unescaped values into `innerHTML`. The demo uses `textContent`; do not regress to unsafe interpolation.
- Do not persist tokens or sensitive domain content in local storage. The intended shell API means plugin UI does not need the user's console credential.
- Keep view code functional when APIs are unavailable, and show loading/empty/error states. Do not assume notifications are realtime.

## Building the demo UI

From repository root:

```sh
pnpm --filter @twodb/plugin-demo build
```

The demo build creates both:

- `dist/server.js`: Node 22 ESM server, with packages external;
- `dist/ui.js`: browser ES2022 ESM module, with packages external.

`ui-package.json` documents UI dependencies (`@twodb/blocks`, `@twodb/plugin-sdk`) but is not a package manifest consumed by the demo build. Because the browser build uses `packages: "external"`, a bare runtime import of Blocks would remain an external bare specifier; the current demo avoids that by using a type-only SDK import and plain DOM. A future host loader must define whether dependencies are bundled, import-mapped, or supplied by the shell. Do not assume a browser can resolve `workspace:*`, package exports, or bare npm imports by itself.

For a self-contained local UI artifact, bundle runtime dependencies deliberately while keeping host-provided singletons (if any) external according to a written loader contract. Include CSS/assets, enforce entry containment, and test the emitted artifact in a real browser. The resolver validates and hashes the UI entry and declared icon; the demo includes `assets/icon.svg`.

## Using Blocks

`@twodb/blocks` is the repository's shared React design system. It exports primitives including `Button`, `Card` and card sections, `Chip`, `Badge`, `Dialog`, form controls, tables, dropdowns, tabs, app-shell pieces, and utilities. Styles are exported as `@twodb/blocks/styles.css`.

A React-based plugin UI should follow `blocks/CONVENTIONS.md`:

- one component per file;
- `partials/` for presentational JSX only;
- `hooks/` for business logic, with a holding hook per component;
- promote a component to Blocks only when it is genuinely reused or clearly generic, not speculatively;
- use Blocks tokens/components rather than recreating console chrome.

Blocks does not provide plugin authentication, RPC, tenancy enforcement, or sandboxing. Its React dependency and CSS/runtime loading need an explicit microfrontend bundling strategy. Avoid shipping a second conflicting React instance if the eventual shell contract provides one. Test focus management, keyboard navigation, responsive layout, dark/light tokens as supported, and cleanup under repeated mount/unmount.

## Host loader and browser security TODO

Before enabling generic or external plugin UI, the console needs all of the following:

1. **Artifact delivery:** entry/icon containment, existence, and digest inclusion are implemented. Still copy immutable artifacts and define complete dependency integrity, MIME/caching/version rules for production.
2. **Loading:** default/named module loading, route mounting, load-error display, and cleanup on selection changes are implemented. Test runtime failures after mount and repeated rapid transitions.
3. **Context propagation:** plugin/workspace/user/Space are derived from authenticated shell state; selection changes remount the view. Test this in the real browser before production use.
4. **RPC membrane:** `context.call` uses the current cookie session and active selection without handing raw session tokens to plugin code. CSRF/origin enforcement and explicit per-method UI grants remain hardening work.
5. **Isolation:** TypeScript interfaces are not a browser security boundary. Same-origin ESM has the origin's DOM/storage/network privileges. For untrusted UI, use a separate origin and sandboxed iframe with a narrowly schema-validated `postMessage` protocol, origin/source checks, capability limits, and no ambient credentials.
6. **Browser policy:** add a deliberate CSP, trusted-types/HTML sanitization strategy where appropriate, navigation/deep-link validation, download/upload CORS rules, and restrictions on popup/top-navigation/network access.
7. **Supply chain:** external UI cannot be trusted merely because `manifest.trust` says internal. Verify publisher/artifact, review permissions, and run external code under an actual isolation boundary.
8. **UX verification:** test current-session expiry, offline/slow/error states, mount/unmount cleanup, selection changes, accessibility, responsive behavior, and direct S3 presigned PUT/GET with CORS. Passkey browser flows need their own end-to-end verification.

The demo has a live dynamically loaded, first-party same-origin microfrontend and a separate built-in Notes form. It is not a third-party isolation boundary or complete PWA; its virtual-authenticator passkey flow is covered by the browser test.
