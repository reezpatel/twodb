# publish-core

Pure, deterministic static-hosting rules for TwoDB Publish. This crate has no network, filesystem, database, async runtime or kernel dependency. It normalizes and validates immutable manifests and configuration, matches safe URL patterns, and chooses a file or redirect. The server still streams bytes and owns HTTP caching, ETags, ranges, compression and host claims.

## Public API

```rust,ignore
pub fn normalize_path(path: &str) -> Result<String>;
pub fn normalize_request_path(path: &str) -> Result<String>;
pub fn normalize_host(host: &str) -> Result<String>;
pub fn validate_slug(slug: &str) -> Result<&str>;
pub fn validate_channel(channel: &str) -> Result<&str>;

pub fn resolve_request(
    path: &str,
    files: &[FileEntry],
    config: &SiteConfig,
) -> Result<Resolved>;

pub fn resolve_request_with_query(
    path: &str,
    files: &[FileEntry],
    config: &SiteConfig,
    query: Option<&str>, // no leading `?`; overrides a query embedded in path
) -> Result<Resolved>;

pub fn headers_for(path: &str, config: &SiteConfig)
    -> Result<std::collections::BTreeMap<String, String>>;
pub fn match_path(pattern: &str, path: &str)
    -> Result<Option<std::collections::BTreeMap<String, String>>>;
pub fn validate_manifest(files: &[FileEntry]) -> Result<()>;
```

`Result<T>` is `std::result::Result<T, publish_core::Error>`. `Error` has public `code: &'static str` and `message: String` fields. Invalid request paths return an error; an ordinary missing page returns `Resolved::NotFound` or a custom-404 file instead.

### Manifest

```rust,ignore
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub sha256: String,       // 64 lowercase hex characters
    pub size: u64,            // original bytes
    pub content_type: String, // JSON name: contentType
}
```

`FileEntry::new(path, sha256, size, content_type)` constructs an entry. `normalize_path` produces the canonical **leading-slash, decoded, Unicode NFC** manifest key. For example, `about.html` becomes `/about.html`. At most 1,024 UTF-8 bytes and 64 segments are allowed. Empty/dot/traversal segments, trailing slashes, backslashes, controls and NUL are rejected. Percent decoding is deliberately **not** part of manifest normalization: a literal `%2f` filename remains literal. `validate_manifest` checks all metadata, canonical paths, NFC duplicates and file/directory collisions. Case variants remain different files.

`normalize_request_path` is the separate public-URL function. It percent-decodes exactly once into UTF-8/NFC, rejects invalid escapes, encoded traversal, NUL/backslash/control/whitespace, and collapses repeated separators. A decoded encoded separator is treated as a real separator. `resolve_request` additionally accepts and splits one query string; fragments are rejected.

`SiteConfig::validate_for(&files)` is the finalize-time check. It includes `validate()` plus manifest validation, requires `/index.html` when SPA is enabled, and requires `not_found_page` to exist when set. There is **no implicit `404.html`**: without `not_found_page`, the server emits its fixed built-in 404.

### Configuration

All config structs use owned `String`/`Vec` values, derive `Clone`, `Debug`, `PartialEq`, `Serialize` and `Deserialize`, and reject unknown JSON fields. JSON uses camelCase.

```rust,ignore
pub struct SiteConfig {
    pub clean_urls: bool,                       // cleanUrls
    pub trailing_slashes: TrailingSlash,        // trailingSlashes
    pub spa: bool,
    pub redirects: Vec<Redirect>,
    pub rewrites: Vec<Rewrite>,
    pub headers: Vec<HeaderRule>,
    pub not_found_page: Option<String>,         // notFoundPage
    pub allow_insecure_local_redirects: bool,   // default false
}

pub enum TrailingSlash { Preserve, Always, Never } // JSON: preserve/always/never

pub struct Redirect {
    pub source: String,
    pub destination: String,
    pub status: u16,          // JSON: type (status accepted as input alias); default 301
    pub preserve_query: bool, // default false
}

pub struct Rewrite { pub source: String, pub destination: String }
pub struct HeaderRule { pub source: String, pub headers: Vec<Header> }
pub struct Header { pub key: String, pub value: String }
```

Use `SiteConfig::default()` for all booleans false, no rules, no custom 404 and `TrailingSlash::Preserve`.

Validation is bounded: 128 KiB serialized config, 100 rules of each kind, 300-byte patterns, 2,048-byte destinations/header values, 30 headers per rule, 100-byte header names, and at most 64 alternatives after brace expansion. Only `301`, `302`, `307` and `308` redirects are accepted. Literal local redirect cycles are rejected. Dynamic patterns are finite, anchored and evaluated only once per request; rewrites never recurse.

Redirect destinations are local `/paths` or credential-free HTTPS URLs. Scheme-relative URLs, `javascript:`/`data:`, credentials, controls, backslashes, dot segments and malformed hosts fail validation. `allow_insecure_local_redirects` is an explicit development exception for HTTP localhost only. Rewrites are always local decoded manifest paths, never external proxying.

Blocked response headers include content length/encoding, transfer/connection/hop-by-hop fields, `Host`, `Set-Cookie`, and Publish routing headers (`X-Publish-*`). Header values reject CR/LF, NUL, other controls and non-ASCII text. `Content-Type` and `Cache-Control` are allowed ordinary validated values; applying any resulting cache semantics safely is the HTTP layer's responsibility.

### Resolution result and exact precedence

```rust,ignore
pub enum Resolved {
    Redirect {
        location: String,
        status: u16,
        headers: BTreeMap<String, String>,
    },
    File {
        file: FileEntry, // owned clone, safe after the caller drops its manifest borrow
        status: u16,     // 200 or 404 for custom not-found content
        headers: BTreeMap<String, String>,
    },
    NotFound { headers: BTreeMap<String, String> },
}
```

Helpers are `status()`, `headers()`, `file() -> Option<&FileEntry>`, and `location() -> Option<&str>`. Header rules run against the normalized **request** path for every outcome, including redirects and custom 404s; later rules replace earlier values case-insensitively. The returned headers are site additions, not a complete HTTP response.

Resolution order is normative:

1. Ordered explicit redirects. Explicit rules preserve the original query only with `preserve_query`.
2. Canonical clean-URL and trailing-slash redirects, only if the target can serve. With clean URLs, `/about.html` redirects to `/about` before its exact file can be served; `/docs/index.html` becomes `/docs/`. These canonical redirects preserve the query.
3. Exact static file, then directory `/index.html`. There are no directory listings.
4. Clean-URL internal lookup (`/about` → `/about.html`).
5. Ordered internal rewrites. First match terminates this stage, even when its target is missing. It looks up a file/directory index directly and never evaluates redirects again.
6. SPA fallback to `/index.html`, only when the final path segment does not look like a file extension. Thus real assets win and missing `/missing.js` or `/image.png` remains a 404.
7. Configured custom 404 file with status **404**, otherwise `NotFound` for the server's fixed response.

### Safe patterns and host labels

Patterns support `*` (within one segment), `**` (across segments), `?` (one non-slash Unicode scalar), `{a,b}` (literal alternatives, bounded nesting/expansion), and `:name` (one complete non-empty segment, substituted into destinations). They are anchored and are never converted to user-supplied regular expressions. Sources start with `/` (the special `**` catch-all is also accepted). Unknown capture references and duplicate source rules fail validation.

`normalize_host` lowercases, applies strict IDNA/UTS #46, removes one trailing root dot and an optional port, and validates labels. It accepts IP literals but rejects URLs, wildcards, lists, paths, credentials and malformed labels.

`validate_slug` returns a 1–40-byte lowercase DNS label. `validate_channel` returns a 1–21-byte lowercase DNS label, reserves `live`, and rejects `--`; the maximum `<channel>--<slug>` preview label is therefore exactly 63 bytes. Neither function silently repairs input—callers generate/slugify first if desired.

## Test

From the repository root, once `plugins/publish/core` exists under the root workspace glob:

```sh
cargo test -p publish-core
```

The integration suite covers NFC/IDNA, traversal and encoded separators, duplicate/colliding manifests, all pattern primitives, redirect precedence and cycles, clean/trailing-slash canonicalization, static-before-rewrite behavior, non-recursive rewrites, SPA assets, custom 404 status, ordered/blocked headers, typed JSON and limits.
