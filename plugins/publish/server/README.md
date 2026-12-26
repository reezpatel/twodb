# Publish

TwoDB static website hosting. The standalone `/publish` app manages server-only sites, immutable releases, expiring public previews, verified custom domains and aggregate-only usage.

## Included

- Browser folder and ZIP deployment. ZIP extraction, path validation and SHA-256 hashing happen locally; Publish never builds or edits a site.
- API deployment through ordinary TwoDB API keys using `publish.deploy.start`, optional ordered manifest chunks, direct object uploads, `publish.upload.finish` and `publish.deploy.finalize`.
- Content-addressed identity/gzip/Brotli objects, workspace-wide deduplication, streamed verification, resumable preparation and atomic promotion/rollback.
- Immutable URL configuration: redirects, rewrites, clean URLs, trailing slashes, SPA fallback, custom 404 and headers. Applying configuration clones the current live release.
- Built-in live and preview addresses, expiring previews, DNS TXT ownership checks and ACME HTTP-01 certificates for custom domains.
- Owner-only interactive move/disable/delete/domain actions; member/API deployment, configuration and promotion; super-admin suspension and maintenance.
- Aggregate usage by site/hour/channel kind. No visitor IP, request path, query, user agent or raw access log is retained.

## Installation

1. Configure normal TwoDB S3-compatible object storage. Publish stores immutable objects below `<workspace>/publish/objects/`. Browsers must reach the direct-upload endpoint with an allowed `PUT` CORS rule.
2. Set `TWODB_SITES_DOMAIN=sites.example.com`. Point both `sites.example.com` and `*.sites.example.com` at the public-site listener. Every live or preview address has one label below this base; a wildcard `*.sites.example.com` certificate covers both.
3. Set `TWODB_SITES_LISTEN=0.0.0.0:4443` and forward public HTTPS with TLS/SNI passthrough. The kernel terminates hosted-site certificates in rustls. Do not pass user-controlled forwarding headers into host selection.
4. For built-in hosts, configure `TWODB_SITES_TLS_CERTIFICATE` and `TWODB_SITES_TLS_KEY` with the wildcard chain/key. These are optional only for an installation serving custom domains that already have ACME certificates.
5. For custom domains, set `TWODB_ACME_DIRECTORY` (use the Let's Encrypt **staging** directory during installation tests) and `TWODB_ACME_CONTACT`. The proxy forwards `/.well-known/acme-challenge/<token>` with the original Host to the kernel. Keys, account credentials and chains remain encrypted in server-wide storage.
6. Add the site's TXT record, then its CNAME to `<slug>.<base>`, from the Domains page. A custom hostname serves Live only after ownership, routing and a valid certificate all succeed.
7. Back up workspace SQLite, server-wide claims/encrypted ACME state and object storage together. Restore drills must verify that host claims cannot point to another restored workspace.

```sh
TWODB_SITES_DOMAIN=sites.example.com
TWODB_SITES_LISTEN=0.0.0.0:4443
TWODB_SITES_TLS_CERTIFICATE=/data/publish-wildcard.pem
TWODB_SITES_TLS_KEY=/data/publish-wildcard-key.pem
TWODB_ACME_DIRECTORY=https://acme-staging-v02.api.letsencrypt.org/directory
TWODB_ACME_CONTACT=ops@example.com
# Optional; Cloudflare DNS-over-HTTPS is the default.
TWODB_DNS_OVER_HTTPS=https://cloudflare-dns.com/dns-query
```

`TWODB_SITES_HTTP=1` is an explicit local-development-only switch for generated site URLs. Do not enable it publicly.

The base domain is installation configuration, not a mutable per-workspace setting. The super-admin limits API changes deployment/channel limits and does not silently change DNS or active host claims. Use `publish.maintenance.run` to retry scheduled cleanup; it requires an interactive super-admin.

## Verification and operational limits

Tests exercise real in-memory storage, duplicate content across sites, 501-file chunked deploys, automatic live promotion, rollback conflicts, preparation recovery, custom 404, HEAD/304/ranges/Brotli, preview expiry, site/domain cleanup and owner/API permission boundaries. A local rustls test performs an actual custom-domain handshake.

A real public-domain DNS and ACME staging issuance/renewal test must be performed on the deployed topology before enabling production Let's Encrypt. Local tests do not prove public DNS propagation, firewall/proxy routing or certificate-authority reachability. Multi-replica route convergence and backup/restore drills also remain operational release checks, not claims of single-process tests.

Large upload verification and public responses are streamed. Compression currently buffers files up to 64 MiB during preparation; larger files are served without prepared compression. Aggregate counters are bounded and flushed by a worker; unflushed counters are included in usage and marked approximate. Analytics are operational counters, not unique-visitor analytics.

There is intentionally no CLI, page editor, build pipeline, SSR/functions, offline app, native app, Publish-specific deploy token or archived v3/Twopager migration.
