# Publish

Static site hosting inside TwoDB — and the console's public front door. A **site** belongs to a Space and has
**versions** (one live, Firebase-Hosting style). Files live in the install's object storage, records in the plugin's own
Postgres schema, and pages are served from a local disk cache.

```
custom domain ─┐
               ├─► console (any host that is not SITE_URL) ─► Publish ─► site by Host ─► active version ─► file
<site>.pages… ─┘                                              ▲
                                              console on SITE_URL ─► app + /api + /apps
```

## The public host claim

`plugin.json` declares:

```json
"publicHost": { "mode": "catch-all", "description": "…" }
```

That is a **request**, not a right. The console serves exactly one public host (its `SITE_URL`) itself, and hands every
other host to the single installed plugin that holds the claim. The claim is stored on `installed_plugin.public_host`
with a partial unique index, so a second claimant cannot install while another holds it — the install fails with
`public_host_taken` naming the current holder. Dropping the field from a later version, or uninstalling the plugin,
releases it.

Anonymous requests arrive on the plugin's private socket as `GET /public/<original path>`, with the visitor's host in
`x-twodb-public-host` (set by the console, never taken from the client). There is **no invocation** — a visitor is not a
user. Object storage is reached with a plugin-signed invocation for the site's workspace
(`issuePluginInvocation`), minted by the plugin itself.

## Model

| thing       | notes                                                                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **site**    | `space_id`, unique `slug`, `active_version_id`, custom `domains` (globally unique), optional built-in host `<slug>.<sitesDomain>`                                          |
| **version** | numbered per site; `draft` (editable) → `final` (immutable). Exactly one is _active_. Rollback = activate an older one                                                     |
| **file**    | path → sha256 blob. Blobs are content-addressed (`sites/<siteId>/<sha256>` in the plugin's storage prefix) and shared between versions, so cloning a version costs nothing |

## Agent workflows

```bash
GW=$SITE_URL/apps/publish

# 1. whole site from a zip (a wrapping folder is stripped; twopager.json at the root = config).
#    Streams as the raw request body, so nothing is buffered or base64-encoded.
curl -X POST "$GW/api/sites/$SITE/zip?message=launch" -H "x-api-key: $KEY" \
     -H "content-type: application/zip" --data-binary @site.zip

# 2. add/replace pages on top of the live site, in one call (clone live → write → publish → activate)
#    POST /apps/publish/api/... is not needed: use the RPC over the same gateway or the console's tool surface.
#    rpc: pages.publish {siteId, pages:[{path:"pricing/index.html", content:"<h1>…</h1>"}], message:"add pricing"}

# 3. staged: draft → files → config → finalize
#    versions.create {fromVersionId}      versions.putFiles {files:[…]}
#    versions.setConfig {config:{…}}      versions.finalize {activate:true}
```

Large archives: `versions.zipUploadUrl` returns a presigned PUT (≤ 64 MiB) plus the `zipKey` to pass to
`versions.uploadZip`. Bigger archives go through the streaming route above.

## Serving rules (per version config / `twopager.json`)

Order: **redirects → static file → rewrites → 404 page** (`404.html` by default, status 404).

```json
{
  "spa": true,
  "cleanUrls": true,
  "trailingSlash": false,
  "redirects": [{ "source": "/old/:slug", "destination": "/blog/:slug", "type": 301 }],
  "rewrites": [{ "source": "/app/**", "destination": "/index.html" }],
  "headers": [{ "source": "**/*.js", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] }],
  "notFoundPage": "404.html"
}
```

Globs: `**` any depth · `*` within a segment · `?` · `{a,b}` · `:name` one segment (usable in redirect destinations).
`spa: true` appends `** → /index.html`. Real files always win over rewrites. Directory paths serve `index.html`.
Default `Cache-Control`: HTML `max-age=0, must-revalidate`, everything else 1 h; ETag = content hash (304 supported).
Redirect targets must be same-site paths or `http(s)` URLs — `//host` and `javascript:` are refused.

## Settings

`settings.get` / `settings.update` (superadmin) hold the pages domain and the size limits: files per version, per-file
size, version size, zip size. The pages domain is seeded from the console's `SITES_DOMAIN` on first boot and then owned
by the plugin.

## Limits worth knowing

- Domain ownership is not verified (first come, first served; one site per domain). Put DNS/TLS in front deliberately.
- Static only: no server-side form handling, no functions. `GET`/`HEAD` only; anything else is a 405.
- Every host that is not `SITE_URL` reaches this plugin. If it is stopped, those hosts answer 503, not a console page.
