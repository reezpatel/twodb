# tools/

Repo-maintenance scripts, not published packages.

## Publish plugins to npmjs.com

Publish every plugin listed in `release-plugins.txt` under the public `@twodb` scope:

```sh
# Authenticate once for an interactive local release, or export NPM_TOKEN in CI.
npm login --registry=https://registry.npmjs.org

# Always validate the packages first. Nothing is uploaded in a dry run.
pnpm run publish 1.0.2 --dry-run

pnpm run publish 1.0.2
```

Use `pnpm run publish`, not `pnpm publish`: the latter is pnpm's built-in package-directory command and treats the version as a path. The script builds all release plugins and stamps both the npm manifest and `plugin.json` in each plugin's `.release` directory. Source package versions are not changed. Stable releases receive the `latest` dist-tag; semver prereleases receive `next`. If a previous run stopped partway through, re-running it skips exact versions that are already published.

Publishing requires an npmjs.com account with publish access to the [`@twodb` scope](https://www.npmjs.com/settings/twodb/packages). A granular automation token can be supplied as `NPM_TOKEN`; it is passed to pnpm as `NODE_AUTH_TOKEN`. Each package is explicitly published with public access to `https://registry.npmjs.org`, independently of GitHub Packages releases.

When installing npmjs.com releases, set `NPM_REGISTRY=https://registry.npmjs.org` and `PRE_INSTALL_PLUGIN=default` to install the same complete release set (including demo). For individual packages, use `npm:@twodb/plugin-<name>`; an omitted version is equivalent to `@latest`. Use `npm:@twodb/plugin-<name>@<version>` to pin a release.

## Other tools

- `scaffold-app.mjs` — stamps the doc trio (AGENTS.md/README.md placeholder,
  manifest.ts/messages.ts/scripts/gen-docs.ts) for every app that hasn't
  been fully built out yet. Safe to re-run — never overwrites a file that
  already exists, so once an app starts getting real content this script
  leaves it alone. Run with `node tools/scaffold-app.mjs`.
