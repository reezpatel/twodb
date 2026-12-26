use publish_core::{
    FileEntry, Header, HeaderRule, Redirect, Resolved, Rewrite, SiteConfig, TrailingSlash, headers_for, match_path, normalize_host,
    normalize_path, normalize_request_path, resolve_request, validate_channel, validate_manifest, validate_slug,
};

fn file(path: &str) -> FileEntry {
    FileEntry::new(path, "a".repeat(64), 42, if path.ends_with(".html") { "text/html; charset=utf-8" } else { "application/octet-stream" })
}

fn files(paths: &[&str]) -> Vec<FileEntry> {
    paths.iter().map(|path| file(path)).collect()
}

fn config() -> SiteConfig {
    SiteConfig::default()
}

fn selected(result: Resolved) -> (u16, Option<String>) {
    (result.status(), result.file().map(|f| f.path.clone()))
}

#[test]
fn canonical_manifest_paths_are_nfc_and_never_urls() {
    assert_eq!(normalize_path("about.html").unwrap(), "/about.html");
    assert_eq!(normalize_path("/caf\u{65}\u{301}/menu.html").unwrap(), "/caf\u{e9}/menu.html");
    assert_eq!(normalize_path("literal%2fname").unwrap(), "/literal%2fname");
    assert_eq!(normalize_path("index.html").unwrap(), "/index.html");
}

#[test]
fn manifest_path_attacks_are_rejected() {
    let bad = [
        "",
        "/",
        "../secret",
        "a/../../secret",
        "/a//b",
        "/a/./b",
        "a/",
        "a\\b",
        "a\0b",
        "/a\nb",
        "/a\r\nSet-Cookie:x",
        "//server/share",
        "C:\\Windows\\win.ini",
        "/a/%2e%2e/b/",
        "/a/\u{7f}",
    ];
    for path in bad {
        assert!(normalize_path(path).is_err(), "accepted {path:?}");
    }
}

#[test]
fn manifest_path_limits_apply_after_nfc() {
    assert!(normalize_path(&format!("/{}", "a".repeat(1_024))).is_ok());
    assert!(normalize_path(&format!("/{}", "a".repeat(1_025))).is_err());
    assert!(normalize_path(&format!("/{}", "e\u{301}".repeat(513))).is_err());
    assert!(normalize_path(((0..65).map(|_| "a/").collect::<String>() + "b").as_str()).is_err());
}

#[test]
fn manifest_validation_rejects_nfc_duplicates_and_collisions() {
    let decomposed = file("/caf\u{65}\u{301}/x");
    assert!(validate_manifest(&[decomposed]).is_err());
    assert!(validate_manifest(&[file("/a"), file("/a")]).is_err());
    assert!(validate_manifest(&[file("/a"), file("/a/b")]).is_err());
    assert!(validate_manifest(&[file("/a/b"), file("/a")]).is_err());
    assert!(validate_manifest(&[file("/a"), file("/A")]).is_ok());
}

#[test]
fn request_path_decodes_once_and_rejects_evasion() {
    assert_eq!(normalize_request_path("/caf%C3%A9").unwrap(), "/caf\u{e9}");
    assert_eq!(normalize_request_path("/cafe%CC%81").unwrap(), "/caf\u{e9}");
    assert_eq!(normalize_request_path("/literal%252fname").unwrap(), "/literal%2fname");
    assert_eq!(normalize_request_path("//a///b/").unwrap(), "/a/b/");
    assert_eq!(normalize_request_path("/").unwrap(), "/");
    for path in [
        "",
        "relative",
        "/%",
        "/%0",
        "/%zz",
        "/%FF",
        "/%00",
        "/..",
        "/a/../b",
        "/%2e%2e/secret",
        "/a%2f..%2fb",
        "/a%5cb",
        "/a?query",
        "/a#fragment",
        "/a b",
        "/a\nb",
    ] {
        assert!(normalize_request_path(path).is_err(), "accepted {path:?}");
    }
}

#[test]
fn encoded_separator_becomes_a_real_segment_before_lookup() {
    let site = files(&["/a/b", "/a%2Fb"]);
    assert_eq!(selected(resolve_request("/a%2fb", &site, &config()).unwrap()), (200, Some("/a/b".into())));
    // Manifest normalization never decodes the literal percent filename.
    let literal = files(&["/a%2Fb"]);
    assert!(matches!(resolve_request("/a%252Fb", &literal, &config()).unwrap(), Resolved::File { .. }));
}

#[test]
fn host_normalization_lowercases_idna_strips_root_dot_and_port() {
    assert_eq!(normalize_host("WWW.Example.COM.").unwrap(), "www.example.com");
    assert_eq!(normalize_host("Example.COM:443").unwrap(), "example.com");
    assert_eq!(normalize_host("b\u{fc}cher.example").unwrap(), "xn--bcher-kva.example");
    assert_eq!(normalize_host("[2001:db8::1]:443").unwrap(), "2001:db8::1");
    assert_eq!(normalize_host("2001:DB8::1").unwrap(), "2001:db8::1");
    assert_eq!(normalize_host("127.0.0.1:8080").unwrap(), "127.0.0.1");
    for host in [
        "",
        "https://example.com",
        "example.com/a",
        "user@example.com",
        "*.example.com",
        "a..example.com",
        ".example.com",
        "example.com..",
        "example.com,evil.com",
        "exa mple.com",
        "example.com:notaport",
        "example.com:65536",
        "[::1",
        "[::1]x",
        "-bad.example",
        "bad-.example",
        "999.999.999.999",
        "a_b.example",
        "example.com\\@evil.com",
    ] {
        assert!(normalize_host(host).is_err(), "accepted {host:?}");
    }
}

#[test]
fn slugs_and_channels_fit_one_preview_dns_label() {
    assert_eq!(validate_slug("pr-123").unwrap(), "pr-123");
    assert_eq!(validate_channel("staging").unwrap(), "staging");
    for bad in ["", "UPPER", "-a", "a-", "a_b", &"a".repeat(41)] {
        assert!(validate_slug(bad).is_err(), "accepted slug {bad:?}");
    }
    for bad in ["", "live", "pr--123", "UPPER", "-a", "a-", &"a".repeat(22)] {
        assert!(validate_channel(bad).is_err(), "accepted channel {bad:?}");
    }
    assert_eq!(format!("{}--{}", "c".repeat(21), "s".repeat(40)).len(), 63);
}

#[test]
fn safe_glob_primitives_are_anchored_and_capture_segments() {
    assert_eq!(match_path("/blog/:slug", "/blog/hello").unwrap().unwrap().get("slug").unwrap(), "hello");
    assert!(match_path("/blog/:slug", "/blog/a/b").unwrap().is_none());
    assert!(match_path("/blog/:slug", "/blog/").unwrap().is_none());
    assert!(match_path("**", "/any/depth/x.js").unwrap().is_some());
    assert!(match_path("/**/*.png", "/a/b/c.png").unwrap().is_some());
    assert!(match_path("/**/*.png", "/c.png").unwrap().is_some());
    assert!(match_path("/*.png", "/a/c.png").unwrap().is_none());
    assert!(match_path("/x.{js,css}", "/x.css").unwrap().is_some());
    assert!(match_path("/file-?.txt", "/file-é.txt").unwrap().is_some());
    assert!(match_path("/a.b", "/aXb").unwrap().is_none());
    assert!(match_path("/literal/(x)+[y]", "/literal/(x)+[y]").unwrap().is_some());
    for bad in ["", "/{", "/}", "/{a}", "/{,a}", "/{a,}", "/a//b", "/a\\b", "/:x/:x"] {
        assert!(match_path(bad, "/a").is_err(), "accepted pattern {bad:?}");
    }
}

#[test]
fn explicit_redirect_precedes_static_and_preserves_query_only_when_requested() {
    let mut c = config();
    c.redirects = vec![
        Redirect { source: "/old/:slug".into(), destination: "/new/:slug".into(), status: 302, preserve_query: false },
        Redirect { source: "/keep".into(), destination: "/target?fixed=1".into(), status: 307, preserve_query: true },
    ];
    let site = files(&["/old/x", "/new/x"]);
    assert_eq!(
        resolve_request("/old/x?a=1", &site, &c).unwrap(),
        Resolved::Redirect { location: "/new/x".into(), status: 302, headers: Default::default() }
    );
    assert_eq!(resolve_request("/keep?a=1", &site, &c).unwrap().location(), Some("/target?fixed=1&a=1"));
}

#[test]
fn redirect_destinations_and_statuses_fail_config_validation() {
    for destination in [
        "//evil.example",
        "javascript:alert(1)",
        "data:text/html,x",
        "http://example.com",
        "https://user@example.com/x",
        "https://example.com\\@evil.com",
        "https://example.com:bad/x",
        "/../secret",
        "/safe\r\nSet-Cookie:x",
        "relative/path",
        "https://example.com/x#fragment",
    ] {
        let mut c = config();
        c.redirects = vec![Redirect { source: "/old".into(), destination: destination.into(), status: 301, preserve_query: false }];
        assert!(c.validate().is_err(), "accepted {destination:?}");
    }
    let mut c = config();
    c.redirects = vec![Redirect { source: "/old".into(), destination: "/new/:missing".into(), status: 301, preserve_query: false }];
    assert!(c.validate().is_err());
    c.redirects[0].destination = "https://example.com/:missing".into();
    assert!(c.validate().is_err());
}

#[test]
fn http_redirect_exception_is_explicit_and_local_only() {
    let mut c = config();
    c.allow_insecure_local_redirects = true;
    c.redirects =
        vec![Redirect { source: "/old".into(), destination: "http://localhost:8080/x".into(), status: 301, preserve_query: false }];
    c.validate().unwrap();
    c.redirects[0].destination = "http://example.com/x".into();
    assert!(c.validate().is_err());
}

#[test]
fn literal_local_redirect_cycles_are_rejected() {
    let mut c = config();
    c.redirects = vec![
        Redirect { source: "/a".into(), destination: "/b".into(), status: 301, preserve_query: false },
        Redirect { source: "/b".into(), destination: "/c".into(), status: 302, preserve_query: false },
        Redirect { source: "/c".into(), destination: "/a".into(), status: 308, preserve_query: false },
    ];
    assert!(c.validate().is_err());
    c.redirects[2].destination = "https://example.com/a".into();
    c.validate().unwrap();
}

#[test]
fn exact_files_and_directory_indexes_work_without_clean_urls() {
    let site = files(&["/index.html", "/about.html", "/docs/index.html", "/404.html"]);
    assert_eq!(selected(resolve_request("/", &site, &config()).unwrap()), (200, Some("/index.html".into())));
    assert_eq!(selected(resolve_request("/docs/", &site, &config()).unwrap()), (200, Some("/docs/index.html".into())));
    assert_eq!(selected(resolve_request("/docs", &site, &config()).unwrap()), (200, Some("/docs/index.html".into())));
    assert!(matches!(resolve_request("/about", &site, &config()).unwrap(), Resolved::NotFound { .. }));
}

#[test]
fn custom_404_is_not_implicit_and_returns_404() {
    let site = files(&["/404.html", "/missing-page.html"]);
    assert!(matches!(resolve_request("/missing", &site, &config()).unwrap(), Resolved::NotFound { .. }));
    let mut c = config();
    c.not_found_page = Some("/missing-page.html".into());
    c.validate_for(&site).unwrap();
    assert_eq!(selected(resolve_request("/missing", &site, &c).unwrap()), (404, Some("/missing-page.html".into())));
    c.not_found_page = Some("/does-not-exist.html".into());
    assert!(c.validate_for(&site).is_err());
}

#[test]
fn clean_urls_canonical_redirect_precedes_exact_file() {
    let site = files(&["/about.html", "/docs/index.html", "/index.html", "/plain.html"]);
    let mut c = config();
    c.clean_urls = true;
    assert_eq!(selected(resolve_request("/about", &site, &c).unwrap()), (200, Some("/about.html".into())));
    assert_eq!(resolve_request("/about.html", &site, &c).unwrap().location(), Some("/about"));
    assert_eq!(resolve_request("/docs/index.html", &site, &c).unwrap().location(), Some("/docs/"));
    assert_eq!(resolve_request("/index.html", &site, &c).unwrap().location(), Some("/"));
    assert_eq!(resolve_request("/about.html?x=1", &site, &c).unwrap().location(), Some("/about?x=1"));
}

#[test]
fn canonical_redirect_only_happens_if_target_exists() {
    let site = files(&["/about.html"]);
    let mut c = config();
    c.clean_urls = true;
    // A clean target exists even though a later rewrite would miss. Canonical
    // routing deliberately happens before rewrites.
    c.rewrites = vec![Rewrite { source: "/about".into(), destination: "/missing".into() }];
    assert_eq!(resolve_request("/about.html", &site, &c).unwrap().location(), Some("/about"));
}

#[test]
fn trailing_slash_policy_is_canonical_and_root_is_stable() {
    let site = files(&["/docs/index.html", "/about.html", "/index.html"]);
    let mut always = SiteConfig { trailing_slashes: TrailingSlash::Always, ..config() };
    assert_eq!(resolve_request("/docs", &site, &always).unwrap().location(), Some("/docs/"));
    assert_eq!(selected(resolve_request("/docs/", &site, &always).unwrap()), (200, Some("/docs/index.html".into())));
    assert_eq!(selected(resolve_request("/", &site, &always).unwrap()), (200, Some("/index.html".into())));
    always.trailing_slashes = TrailingSlash::Never;
    assert_eq!(resolve_request("/docs/", &site, &always).unwrap().location(), Some("/docs"));
    always.clean_urls = true;
    assert_eq!(resolve_request("/about/", &site, &always).unwrap().location(), Some("/about"));
}

#[test]
fn static_file_wins_over_rewrite_and_rewrite_does_not_reenter_redirects() {
    let site = files(&["/app.js", "/real.js", "/index.html", "/secret"]);
    let mut c = config();
    c.rewrites = vec![Rewrite { source: "/**".into(), destination: "/index.html".into() }];
    assert_eq!(selected(resolve_request("/app.js", &site, &c).unwrap()), (200, Some("/app.js".into())));
    c.redirects = vec![Redirect { source: "/index.html".into(), destination: "/secret".into(), status: 301, preserve_query: false }];
    c.rewrites = vec![Rewrite { source: "/old/**".into(), destination: "/index.html".into() }];
    assert_eq!(selected(resolve_request("/old/route", &site, &c).unwrap()), (200, Some("/index.html".into())));
}

#[test]
fn first_matching_rewrite_stops_even_when_target_is_missing() {
    let site = files(&["/index.html", "/other.html"]);
    let mut c = config();
    c.spa = true;
    c.rewrites = vec![
        Rewrite { source: "/app/**".into(), destination: "/missing.html".into() },
        Rewrite { source: "/app/**".into(), destination: "/other.html".into() },
    ];
    // Duplicate ambiguous rules are rejected at validation time.
    assert!(c.validate().is_err());
    c.rewrites.pop();
    assert!(matches!(resolve_request("/app/deep", &site, &c).unwrap(), Resolved::NotFound { .. }));
}

#[test]
fn rewrites_capture_named_segments_but_never_proxy() {
    let site = files(&["/users/alice/index.html"]);
    let mut c = config();
    c.rewrites = vec![Rewrite { source: "/u/:name".into(), destination: "/users/:name/index.html".into() }];
    assert_eq!(selected(resolve_request("/u/alice", &site, &c).unwrap()), (200, Some("/users/alice/index.html".into())));
    c.rewrites[0].destination = "https://example.com/x".into();
    assert!(c.validate().is_err());
}

#[test]
fn spa_real_assets_win_missing_assets_404_and_routes_fall_back() {
    let site = files(&["/index.html", "/app.js", "/assets/logo.png", "/api/data.json", "/404.html"]);
    let mut c = config();
    c.spa = true;
    c.validate_for(&site).unwrap();
    assert_eq!(selected(resolve_request("/users/42/settings", &site, &c).unwrap()), (200, Some("/index.html".into())));
    assert_eq!(selected(resolve_request("/app.js", &site, &c).unwrap()), (200, Some("/app.js".into())));
    assert_eq!(selected(resolve_request("/api/data.json", &site, &c).unwrap()), (200, Some("/api/data.json".into())));
    for path in ["/missing.js", "/assets/missing.png", "/.env"] {
        assert!(matches!(resolve_request(path, &site, &c).unwrap(), Resolved::NotFound { .. }), "SPA swallowed {path}");
    }
    assert_eq!(selected(resolve_request("/about.", &site, &c).unwrap()), (200, Some("/index.html".into())));
    let empty = files(&["/app.js"]);
    assert!(c.validate_for(&empty).is_err());
}

#[test]
fn ordered_headers_later_rules_override_case_insensitively() {
    let mut c = config();
    c.headers = vec![
        HeaderRule {
            source: "/**".into(),
            headers: vec![
                Header { key: "X-A".into(), value: "one".into() },
                Header { key: "Cache-Control".into(), value: "public".into() },
            ],
        },
        HeaderRule {
            source: "/**/*.js".into(),
            headers: vec![
                Header { key: "x-a".into(), value: "two".into() },
                Header { key: "Content-Type".into(), value: "text/javascript".into() },
            ],
        },
    ];
    let headers = headers_for("/a/b.js", &c).unwrap();
    assert_eq!(headers.get("x-a").unwrap(), "two");
    assert_eq!(headers.get("cache-control").unwrap(), "public");
    let one = headers_for("/a.html", &c).unwrap();
    assert_eq!(one.get("x-a").unwrap(), "one");
    assert!(!one.contains_key("content-type"));
}

#[test]
fn response_headers_are_present_on_files_redirects_and_custom_404() {
    let site = files(&["/file", "/missing.html"]);
    let mut c = config();
    c.not_found_page = Some("/missing.html".into());
    c.redirects = vec![Redirect { source: "/old".into(), destination: "/new".into(), status: 301, preserve_query: false }];
    c.headers = vec![HeaderRule { source: "/**".into(), headers: vec![Header { key: "X-Site".into(), value: "yes".into() }] }];
    for path in ["/file", "/old", "/missing"] {
        assert_eq!(resolve_request(path, &site, &c).unwrap().headers().get("x-site").unwrap(), "yes");
    }
}

#[test]
fn blocked_and_malformed_headers_are_rejected() {
    for name in [
        "Content-Length",
        "Content-Encoding",
        "Transfer-Encoding",
        "Connection",
        "Host",
        "Set-Cookie",
        "Upgrade",
        "Keep-Alive",
        "TE",
        "Trailer",
        "Proxy-Authorization",
        "X-Publish-Release",
        "Bad_Header",
        "Bad Header",
        "",
    ] {
        let mut c = config();
        c.headers = vec![HeaderRule { source: "/**".into(), headers: vec![Header { key: name.into(), value: "x".into() }] }];
        assert!(c.validate().is_err(), "accepted header {name:?}");
    }
    for value in ["x\r\nSet-Cookie: bad", "x\0y", "x\u{7f}", "snowman-☃"] {
        let mut c = config();
        c.headers = vec![HeaderRule { source: "/**".into(), headers: vec![Header { key: "X-Test".into(), value: value.into() }] }];
        assert!(c.validate().is_err(), "accepted header value {value:?}");
    }
}

#[test]
fn malformed_manifest_is_never_served_even_if_lookup_would_match() {
    let mut bad = file("../index.html");
    bad.sha256 = "not-a-hash".into();
    let mut c = config();
    c.spa = true;
    assert!(resolve_request("/", &[bad], &c).is_err());
}

#[test]
fn typed_json_uses_publish_names_and_rejects_unknown_fields() {
    let c: SiteConfig = serde_json::from_str(
        r#"{"cleanUrls":true,"trailingSlashes":"never","spa":true,"redirects":[{"source":"/old/:id","destination":"/new/:id","type":308}],"notFoundPage":"/404.html"}"#,
    )
    .unwrap();
    assert!(c.clean_urls);
    assert_eq!(c.trailing_slashes, TrailingSlash::Never);
    assert_eq!(c.redirects[0].status, 308);
    assert!(serde_json::from_str::<SiteConfig>(r#"{"clean_urls":true,"unknown":1}"#).is_err());
    let f: FileEntry = serde_json::from_str(
        r#"{"path":"/x","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","size":1,"contentType":"text/plain"}"#,
    )
    .unwrap();
    assert_eq!(f.path, "/x");
}

#[test]
fn rule_and_file_limits_are_enforced() {
    let mut c = config();
    c.redirects =
        (0..101).map(|i| Redirect { source: format!("/{i}"), destination: "/new".into(), status: 301, preserve_query: false }).collect();
    assert!(c.validate().is_err());
    let too_many = (0..100_001).map(|i| file(&format!("/{i}"))).collect::<Vec<_>>();
    assert!(validate_manifest(&too_many).is_err());
}

#[test]
fn captures_cannot_turn_redirects_or_rewrites_unsafe() {
    let mut c = config();
    c.redirects = vec![Redirect { source: "/:name".into(), destination: "/:name".into(), status: 301, preserve_query: false }];
    let result = resolve_request("/%2Fevil.example", &files(&["/index.html"]), &c).unwrap();
    assert_eq!(result.location(), Some("/evil.example"), "ordinary repeated separators are normalized safely");
    // A decoded query marker cannot become a redirect query/authority boundary.
    assert!(resolve_request("/%3F%2Fevil.example", &files(&["/index.html"]), &c).is_err());

    let mut c = config();
    c.rewrites = vec![Rewrite { source: "/:name".into(), destination: "/:name".into() }];
    assert!(resolve_request("/%2e%2e", &files(&["/index.html"]), &c).is_err());
    let result = resolve_request("/a%2Fb", &files(&["/index.html"]), &c).unwrap();
    assert!(result.file().is_none(), "encoded slash must not become a single named capture");
}

#[test]
fn pathological_globs_have_bounded_memoized_work() {
    let path = format!("/{}!", "a/".repeat(30));
    assert!(match_path("/**/**/**/**/**/*.png", &path).unwrap().is_none());
    let path = format!("/{}!", "ab".repeat(100));
    assert!(match_path("/*a*a*a*a*a*a*a*a*b", &path).unwrap().is_none());
}

#[test]
fn clean_url_and_trailing_slash_canonical_targets_must_resolve() {
    let site = files(&["/about.html", "/docs/index.html"]);
    let mut clean = SiteConfig { clean_urls: true, ..config() };
    // `/docs/index.html` -> `/docs/`, and that directory target really exists.
    assert_eq!(resolve_request("/docs/index.html", &site, &clean).unwrap().location(), Some("/docs/"));
    // An unrelated extension must never be stripped by clean URLs.
    assert_eq!(selected(resolve_request("/about.html?x=1", &site, &clean).unwrap()).0, 301);
    clean.trailing_slashes = TrailingSlash::Always;
    // No directory index at `/about/index.html`, so no trailing-slash loop.
    assert_eq!(selected(resolve_request("/about", &site, &clean).unwrap()), (200, Some("/about.html".into())));
}

#[test]
fn redirect_status_and_https_ipv6_are_checked() {
    for status in [200, 300, 303, 305, 306, 309, 404] {
        let mut c = config();
        c.redirects = vec![Redirect { source: "/old".into(), destination: "/new".into(), status, preserve_query: false }];
        assert!(c.validate().is_err());
    }
    let mut c = config();
    c.redirects =
        vec![Redirect { source: "/old".into(), destination: "https://[2001:db8::1]:443/x".into(), status: 301, preserve_query: false }];
    c.validate().unwrap();
    c.redirects[0].destination = "https://[not-an-ip]/x".into();
    assert!(c.validate().is_err());
}
