use publish::Publish;
use publish::tables;
use publish_api::*;
use sha2::{Digest, Sha256};
use twodb_sdk::HttpRequest;
use twodb_sdk_test::{Caller, TestKernel};

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> T {
        // SAFETY: integration tests run in separate processes; no other thread reads this variable.
        unsafe {
            std::env::set_var("TWODB_SITES_DOMAIN", "sites.example.test");
        }
        let k = TestKernel::start(|k| k.plugin::<Publish>()).await;
        k.space("work").await;
        k.space("home").await;
        T { k }
    }
    fn who(&self) -> Caller<'_> {
        self.k.as_owner().in_space("work")
    }
    async fn create(&self) -> SiteDetails {
        self.who()
            .call(CreateSite {
                operation_id: "create-site-0001".into(),
                name: "Docs".into(),
                slug: Some("docs".into()),
                space: self.k.space("work").await,
            })
            .await
            .unwrap()
    }
    fn spec(path: &str, bytes: &[u8]) -> FileSpec {
        FileSpec { path: path.into(), sha256: hex::encode(Sha256::digest(bytes)), size: bytes.len() as u64, content_type: None }
    }
    async fn deploy(&self, site: &SiteDetails, message: &str, entries: Vec<(&str, &[u8])>, operation: &str) -> ReleaseInfo {
        let files = entries.iter().map(|(p, b)| Self::spec(p, b)).collect();
        let session = self
            .who()
            .call(StartDeploy {
                site: site.site.id,
                operation_id: operation.into(),
                kind: "api".into(),
                files,
                manifest_hash: None,
                chunk_count: None,
                message: message.into(),
                channel: None,
                promote: false,
            })
            .await
            .unwrap();
        if message == "first" {
            assert_eq!(session.missing.len(), entries.len());
        }
        for (path, bytes) in entries.iter() {
            let Some(instruction) = session.missing.iter().find(|i| i.path == *path) else { continue };
            self.k.files().upload(&instruction.link, bytes.to_vec()).unwrap();
            self.who()
                .call(FinishUpload {
                    site: site.site.id,
                    upload: session.id,
                    path: instruction.path.clone(),
                    attempt: instruction.attempt.clone(),
                })
                .await
                .unwrap();
        }
        let req = FinalizeDeploy { site: site.site.id, upload: session.id, finalize_key: format!("finalize-{operation}") };
        let release = self.who().call(req.clone()).await.unwrap();
        let again = self.who().call(req).await.unwrap();
        assert_eq!(release.id, again.id);
        for (_, e) in self.k.run_jobs().await {
            assert_eq!(e, None);
        }
        self.who().call(GetRelease { site: site.site.id, release: release.id }).await.unwrap().release
    }
    async fn public(&self, host: &str, path: &str) -> (u16, String, String) {
        let response = self.public_request(host, path, http::Method::GET, &[]).await;
        (response.0, String::from_utf8_lossy(&response.1).into(), response.2.get("etag").cloned().unwrap_or_default())
    }
    async fn public_request(
        &self,
        host: &str,
        path: &str,
        method: http::Method,
        extra: &[(&str, &str)],
    ) -> (u16, Vec<u8>, std::collections::BTreeMap<String, String>) {
        let mut headers = http::HeaderMap::new();
        headers.insert(http::header::HOST, host.parse().unwrap());
        for (name, value) in extra {
            headers.insert(http::header::HeaderName::from_bytes(name.as_bytes()).unwrap(), value.parse().unwrap());
        }
        let request = HttpRequest {
            method,
            path: path.into(),
            query: "".into(),
            headers,
            browser_credential: None,
            body: futures_util::stream::empty().boxed(),
        };
        let reply = self.k.kernel().website_from_outside(self.k.workspace().id(), request).await.unwrap();
        use futures_util::StreamExt;
        let bytes = reply.body.map(|p| p.unwrap()).collect::<Vec<_>>().await.concat();
        (
            reply.status.as_u16(),
            bytes,
            reply.headers.iter().map(|(k, v)| (k.as_str().into(), v.to_str().unwrap_or_default().into())).collect(),
        )
    }
}

#[tokio::test]
async fn same_content_dedupes_paths_and_sites_and_prepare_is_resumable() {
    let t = T::start().await;
    let first = t.create().await;
    let request = CreateSite {
        operation_id: "create-site-0001".into(),
        name: "Docs".into(),
        slug: Some("docs".into()),
        space: t.k.space("work").await,
    };
    assert_eq!(t.who().call(request.clone()).await.unwrap().site.id, first.site.id);
    let changed = CreateSite { name: "Different".into(), ..request };
    assert_eq!(t.who().call(changed).await.unwrap_err().code, "publish.operation_conflict");
    let second = t
        .who()
        .call(CreateSite {
            operation_id: "create-site-0002".into(),
            name: "Second".into(),
            slug: Some("second".into()),
            space: t.k.space("work").await,
        })
        .await
        .unwrap();
    let content = b"shared content that can be compressed".repeat(60);
    let session = t
        .who()
        .call(StartDeploy {
            site: first.site.id,
            operation_id: "dedupe-start-01".into(),
            kind: "api".into(),
            files: vec![T::spec("/one.txt", &content), T::spec("/two.txt", &content)],
            manifest_hash: None,
            chunk_count: None,
            message: "same".into(),
            channel: None,
            promote: false,
        })
        .await
        .unwrap();
    assert_eq!(session.missing.len(), 1);
    t.k.files().upload(&session.missing[0].link, content.clone()).unwrap();
    let done = t
        .who()
        .call(FinishUpload {
            site: first.site.id,
            upload: session.id,
            path: session.missing[0].path.clone(),
            attempt: session.missing[0].attempt.clone(),
        })
        .await
        .unwrap();
    assert_eq!(done.uploaded_files, 2);
    assert!(done.files.iter().all(|f| f.state == "ready"));
    let release =
        t.who().call(FinalizeDeploy { site: first.site.id, upload: session.id, finalize_key: "dedupe-final-01".into() }).await.unwrap();
    // Simulate a completed durable file update before a process restart. The old job is safe to repeat.
    t.k.workspace()
        .transaction(move |db| {
            let table = <publish::tables::ReleaseFileRow as twodb_sdk::Row>::info().full_name();
            let release_table = <publish::tables::ReleaseRow as twodb_sdk::Row>::info().full_name();
            let path = "/one.txt".to_string();
            db.execute(
                &format!("UPDATE {table} SET compression_done = 1 WHERE release_id = ?1 AND path = ?2"),
                (release.id.to_string(), path),
            )
            .map_err(twodb_sdk::Error::internal)?;
            db.execute(&format!("UPDATE {release_table} SET prepared_files = 1 WHERE id = ?1"), [release.id.to_string()])
                .map_err(twodb_sdk::Error::internal)?;
            Ok::<(), twodb_sdk::Error>(())
        })
        .await
        .unwrap();
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
    let ready = t.who().call(GetRelease { site: first.site.id, release: release.id }).await.unwrap();
    assert_eq!(ready.release.status, "ready");
    assert_eq!(ready.release.prepared_files, 2);
    assert_eq!(ready.release.created_by_name, "the owner");
    let second_deploy = t.deploy(&second, "second", vec![("/index.html", &content)], "dedupe-second-01").await;
    assert_eq!(second_deploy.status, "ready");
    let keys = t.k.files().keys();
    let identity = keys.iter().filter(|k| k.ends_with(&T::spec("/index.html", &content).sha256)).count();
    assert_eq!(identity, 1, "one identity object across sites: {keys:?}");
    let usage = t.who().call(GetUsage { site: Some(first.site.id), days: 30 }).await.unwrap();
    assert_eq!(usage.release_count, 1);
    assert!(usage.gzip_bytes > 0 && usage.brotli_bytes > 0);
    assert_eq!(usage.original_bytes, content.len() as u64);
}

#[tokio::test]
async fn complete_deploy_delta_rollback_and_scope() {
    let t = T::start().await;
    let site = t.create().await;
    assert_eq!(site.channels.len(), 1);
    assert_eq!(site.channels[0].name, "live");
    let html = b"<html><body>First published version with enough text to prepare encodings. ".repeat(30);
    let css = b"body { color: rebeccapurple; }".repeat(20);
    let first = t.deploy(&site, "first", vec![("/index.html", &html), ("/assets/app.css", &css)], "deploy-0001").await;
    assert_eq!(first.status, "ready");
    assert!(first.ready_at.is_some());
    let live = site.channels[0].clone();
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: live.id,
            release: first.id,
            expected_revision: live.revision,
            operation_id: "promote-0001".into(),
            rollback: false,
        })
        .await
        .unwrap();
    let response = t.public("docs.sites.example.test", "/").await;
    assert_eq!(response.0, 200);
    assert!(response.1.contains("First published"));
    assert!(!response.2.is_empty());
    // The unchanged CSS object is deduplicated on the second deployment.
    let second_session = t
        .who()
        .call(StartDeploy {
            site: site.site.id,
            operation_id: "deploy-0002".into(),
            kind: "api".into(),
            files: vec![T::spec("/index.html", b"second"), T::spec("/assets/app.css", &css)],
            manifest_hash: None,
            chunk_count: None,
            message: "second".into(),
            channel: None,
            promote: false,
        })
        .await
        .unwrap();
    assert_eq!(second_session.missing.len(), 1);
    assert_eq!(second_session.missing[0].path, "/index.html");
    t.who().call(AbortDeploy { site: site.site.id, upload: second_session.id }).await.unwrap();
    // Another space cannot use this site's id.
    let wrong = t.k.as_owner().in_space("home").call(GetSite { site: site.site.id }).await;
    assert_eq!(wrong.unwrap_err().code, "publish.not_found");
    // A stale promotion cannot overwrite a newer pointer.
    let second = t.deploy(&site, "second", vec![("/index.html", b"second"), ("/assets/app.css", &css)], "deploy-0003").await;
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: live.id,
            release: second.id,
            expected_revision: 1,
            operation_id: "promote-0002".into(),
            rollback: false,
        })
        .await
        .unwrap();
    let stale = t
        .who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: live.id,
            release: first.id,
            expected_revision: 1,
            operation_id: "promote-stale".into(),
            rollback: true,
        })
        .await;
    assert_eq!(stale.unwrap_err().code, "publish.channel_changed");
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: live.id,
            release: first.id,
            expected_revision: 2,
            operation_id: "rollback-001".into(),
            rollback: true,
        })
        .await
        .unwrap();
    assert!(t.public("docs.sites.example.test", "/").await.1.contains("First published"));
}

#[tokio::test]
async fn upload_is_required_and_api_keys_follow_interactive_rules() {
    let t = T::start().await;
    let site = t.create().await;
    let session = t
        .who()
        .call(StartDeploy {
            site: site.site.id,
            operation_id: "missing-upload".into(),
            kind: "api".into(),
            files: vec![T::spec("/index.html", b"hello")],
            manifest_hash: None,
            chunk_count: None,
            message: "".into(),
            channel: None,
            promote: false,
        })
        .await
        .unwrap();
    let early = t.who().call(FinalizeDeploy { site: site.site.id, upload: session.id, finalize_key: "finalize-early".into() }).await;
    assert_eq!(early.unwrap_err().code, "publish.upload_incomplete");
    let domain = t
        .who()
        .call(AddDomain { site: site.site.id, operation_id: "domain-add-01".into(), hostname: "www.example.com".into() })
        .await
        .unwrap();
    assert_eq!(domain.status, "pending");
    let by_key = t
        .who()
        .api_key()
        .call(AddDomain { site: site.site.id, operation_id: "domain-add-02".into(), hostname: "other.example.com".into() })
        .await;
    assert_eq!(by_key.unwrap_err().code, "interactive_only");
}

#[tokio::test]
async fn chunked_deploy_and_traffic_are_real() {
    let t = T::start().await;
    let site = t.create().await;
    let entries = (0..501).map(|i| (format!("/asset-{i:04}.txt"), format!("content {i}").into_bytes())).collect::<Vec<_>>();
    let specs = entries.iter().map(|(p, b)| T::spec(p, b)).collect::<Vec<_>>();
    let chunks = specs.chunks(500).collect::<Vec<_>>();
    let mut combined = Vec::new();
    for chunk in &chunks {
        combined.extend_from_slice(&hex::decode(tables::manifest_hash(chunk).unwrap()).unwrap());
    }
    let combined_hash = hex::encode(Sha256::digest(combined));
    let started = t
        .who()
        .call(StartDeploy {
            site: site.site.id,
            operation_id: "large-deploy-01".into(),
            kind: "api".into(),
            files: vec![],
            manifest_hash: Some(combined_hash.clone()),
            chunk_count: Some(2),
            message: "large".into(),
            channel: None,
            promote: false,
        })
        .await
        .unwrap();
    assert_eq!(started.manifest_hash, combined_hash);
    for (i, chunk) in chunks.iter().enumerate() {
        t.who()
            .call(PutManifestChunk {
                site: site.site.id,
                upload: started.id,
                index: i as u32,
                hash: tables::manifest_hash(chunk).unwrap(),
                files: chunk.to_vec(),
            })
            .await
            .unwrap();
    }
    let session = t.who().call(CloseManifest { site: site.site.id, upload: started.id }).await.unwrap();
    assert_eq!(session.file_count, 501);
    assert_eq!(session.files.len(), 501);
    assert!(session.manifest_complete);
    for f in &session.files {
        if f.state != "ready" {
            let i = session.missing.iter().find(|i| i.path == f.path).unwrap();
            let bytes = &entries.iter().find(|(p, _)| p == &f.path).unwrap().1;
            t.k.files().upload(&i.link, bytes.clone()).unwrap();
            t.who()
                .call(FinishUpload { site: site.site.id, upload: session.id, path: f.path.clone(), attempt: i.attempt.clone() })
                .await
                .unwrap();
        }
    }
    let release =
        t.who().call(FinalizeDeploy { site: site.site.id, upload: session.id, finalize_key: "large-finalize-1".into() }).await.unwrap();
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
    let ready = t.who().call(GetRelease { site: site.site.id, release: release.id }).await.unwrap();
    assert_eq!(ready.release.status, "ready");
    assert_eq!(ready.files.len(), 500);
    let after = ready.files.last().unwrap().path.clone();
    let page = t.who().call(ReleaseFiles { site: site.site.id, release: release.id, after: Some(after), count: 1 }).await.unwrap();
    assert_eq!(page.len(), 1);
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: site.channels[0].id,
            release: release.id,
            expected_revision: 0,
            operation_id: "large-promote-1".into(),
            rollback: false,
        })
        .await
        .unwrap();
    assert_eq!(t.public("docs.sites.example.test", "/asset-0500.txt").await.1, "content 500");
    let usage = t.who().call(GetUsage { site: Some(site.site.id), days: 1 }).await.unwrap();
    let raw = t.k.as_owner().in_space("work").call(GetUsage { site: Some(site.site.id), days: 90 }).await.unwrap();
    assert_eq!(raw.request_count, 1, "site points: {:?}", raw.points);
    let all_usage = t.k.as_owner().in_space("work").call(GetUsage { site: None, days: 90 }).await.unwrap();
    assert_eq!(all_usage.request_count, 1, "all points: {:?}", all_usage.points);
    assert_eq!(usage.request_count, 1);
    assert_eq!(usage.response_bytes, 11);
    assert_eq!(usage.points[0].status_2xx, 1);
    let overview = t.who().call(OverviewCall {}).await.unwrap();
    assert_eq!(overview.requests_30d, 1);
    assert_eq!(overview.response_bytes_30d, 11);
}

#[tokio::test]
async fn configuration_apply_retries_and_disabled_sites_do_not_serve() {
    let t = T::start().await;
    let site = t.create().await;
    let release = t.deploy(&site, "first", vec![("/index.html", b"hello"), ("/404.html", b"missing")], "config-source-01").await;
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: site.channels[0].id,
            release: release.id,
            expected_revision: 0,
            operation_id: "config-promote-01".into(),
            rollback: false,
        })
        .await
        .unwrap();
    let cfg = serde_json::json!({"cleanUrls":true,"spa":true,"notFoundPage":"/404.html","redirects":[],"rewrites":[],"headers":[]});
    let request = ApplyConfig {
        site: site.site.id,
        config: cfg,
        expected_config_revision: 0,
        source_release: release.id,
        expected_channel_revision: 1,
        operation_id: "apply-once-0001".into(),
    };
    let first = t.who().call(request.clone()).await.unwrap();
    let again = t.who().call(request).await.unwrap();
    assert_eq!(first.id, again.id);
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
    let details = t.who().call(GetSite { site: site.site.id }).await.unwrap();
    assert_eq!(details.site.live_release, Some(first.id));
    t.who().call(SetSiteEnabled { site: site.site.id, enabled: false, expected_revision: details.site.route_revision }).await.unwrap();
    assert_eq!(t.public("docs.sites.example.test", "/").await.0, 503);
}

#[tokio::test]
async fn domain_is_not_active_without_ownership_route_and_certificate() {
    let t = T::start().await;
    let site = t.create().await;
    let domain = t
        .who()
        .call(AddDomain { site: site.site.id, operation_id: "domain-active-01".into(), hostname: "www.example.com".into() })
        .await
        .unwrap();
    let after = t.who().call(VerifyDomain { site: site.site.id, domain: domain.id }).await.unwrap();
    assert_ne!(after.status, "active");
    assert!(!after.ownership_verified || !after.route_verified || after.certificate_state != "active");
    let redirected = t.who().call(SetDomainRouting { site: site.site.id, domain: domain.id, redirect_to: None }).await;
    assert_eq!(redirected.unwrap_err().code, "publish.domain_not_ready");
    t.who().call(RemoveDomain { site: site.site.id, domain: domain.id }).await.unwrap();
    let again = t
        .who()
        .call(AddDomain { site: site.site.id, operation_id: "domain-active-02".into(), hostname: "www.example.com".into() })
        .await
        .unwrap();
    assert_eq!(again.hostname, "www.example.com");
}

#[tokio::test]
async fn public_http_supports_head_conditional_ranges_compression_and_custom_404() {
    let t = T::start().await;
    let site = t.create().await;
    let html = b"<html><body>repeat this content so both compressed variants are prepared</body></html>".repeat(40);
    let release =
        t.deploy(&site, "http", vec![("/index.html", &html), ("/404.html", &html), ("/asset.bin", b"0123456789")], "http-deploy-01").await;
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: site.channels[0].id,
            release: release.id,
            expected_revision: 0,
            operation_id: "http-promote-01".into(),
            rollback: false,
        })
        .await
        .unwrap();
    let config = serde_json::json!({"cleanUrls":true,"notFoundPage":"/404.html"});
    t.who()
        .call(ApplyConfig {
            site: site.site.id,
            config,
            expected_config_revision: 0,
            source_release: release.id,
            expected_channel_revision: 1,
            operation_id: "http-config-01".into(),
        })
        .await
        .unwrap();
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
    let live = t.who().call(GetSite { site: site.site.id }).await.unwrap();
    let missing = t.public_request("docs.sites.example.test", "/missing", http::Method::GET, &[]).await;
    assert_eq!(missing.0, 404);
    assert!(String::from_utf8_lossy(&missing.1).contains("repeat this content"));
    assert_eq!(missing.2.get("content-length").map(String::as_str), Some(html.len().to_string().as_str()));
    let head = t.public_request("docs.sites.example.test", "/", http::Method::HEAD, &[]).await;
    assert_eq!(head.0, 200);
    assert!(head.1.is_empty());
    assert_eq!(head.2.get("content-length").map(String::as_str), Some(html.len().to_string().as_str()));
    let get = t.public_request("docs.sites.example.test", "/", http::Method::GET, &[]).await;
    let etag = get.2.get("etag").unwrap().clone();
    let cached = t.public_request("docs.sites.example.test", "/", http::Method::GET, &[("if-none-match", &etag)]).await;
    assert_eq!(cached.0, 304);
    assert!(cached.1.is_empty());
    let range = t.public_request("docs.sites.example.test", "/asset.bin", http::Method::GET, &[("range", "bytes=2-4")]).await;
    assert_eq!(range.0, 206);
    assert_eq!(range.1, b"234");
    assert_eq!(range.2.get("content-range").map(String::as_str), Some("bytes 2-4/10"));
    let unsatisfied = t.public_request("docs.sites.example.test", "/asset.bin", http::Method::GET, &[("range", "bytes=100-")]).await;
    assert_eq!(unsatisfied.0, 416);
    assert_eq!(unsatisfied.2.get("content-range").map(String::as_str), Some("bytes */10"));
    let br = t.public_request("docs.sites.example.test", "/", http::Method::GET, &[("accept-encoding", "br")]).await;
    assert_eq!(br.2.get("content-encoding").map(String::as_str), Some("br"));
    assert!(br.1.len() < html.len());
    let mut plain = Vec::new();
    std::io::Read::read_to_end(&mut brotli::Decompressor::new(br.1.as_slice(), 4096), &mut plain).unwrap();
    assert_eq!(plain, html);
    let br_range =
        t.public_request("docs.sites.example.test", "/", http::Method::GET, &[("accept-encoding", "br"), ("range", "bytes=0-2")]).await;
    assert_eq!(br_range.0, 206);
    assert_eq!(br_range.2.get("content-encoding").map(String::as_str), Some("br"));
    assert!(br_range.2.get("content-range").unwrap().ends_with(&format!("/{}", br.1.len())));
    assert!(live.site.live_release.is_some());
}

#[tokio::test]
async fn previews_domains_sites_and_unreferenced_objects_expire_safely() {
    let t = T::start().await;
    t.k.wait(std::time::Duration::from_millis(1000));
    let site = t.create().await;
    let release = t.deploy(&site, "lifecycle", vec![("/index.html", b"live")], "lifecycle-deploy-01").await;
    let preview = t
        .who()
        .call(CreateChannel {
            site: site.site.id,
            operation_id: "preview-life-01".into(),
            name: "review".into(),
            expires_at: t.k.kernel().now() + 7_200_000,
        })
        .await
        .unwrap();
    assert_eq!(
        t.who()
            .call(CreateChannel {
                site: site.site.id,
                operation_id: "preview-life-01".into(),
                name: "review".into(),
                expires_at: preview.expires_at.unwrap()
            })
            .await
            .unwrap()
            .id,
        preview.id
    );
    t.who()
        .call(PromoteChannel {
            site: site.site.id,
            channel: preview.id,
            release: release.id,
            expected_revision: 0,
            operation_id: "preview-promote-01".into(),
            rollback: false,
        })
        .await
        .unwrap();
    assert_eq!(t.public("review--docs.sites.example.test", "/").await.0, 200);
    t.k.wait(std::time::Duration::from_millis(7_600_000));
    assert_eq!(t.public("review--docs.sites.example.test", "/").await.0, 404);
    t.who()
        .call(UpdateChannel { site: site.site.id, channel: preview.id, expires_at: t.k.kernel().now() + 7_200_000, expected_revision: 1 })
        .await
        .unwrap();
    assert_eq!(t.public("review--docs.sites.example.test", "/").await.0, 200);
    t.k.wait(std::time::Duration::from_millis(94_000_000));
    t.k.as_owner().super_admin().call(RunMaintenance {}).await.unwrap();
    let channels = t.who().call(ListChannels { site: site.site.id }).await.unwrap();
    assert!(!channels.iter().any(|c| c.id == preview.id));
    let domain = t
        .who()
        .call(AddDomain { site: site.site.id, operation_id: "domain-expire-01".into(), hostname: "expired.example.com".into() })
        .await
        .unwrap();
    t.k.wait(std::time::Duration::from_millis(87_000_000));
    t.k.as_owner().super_admin().call(RunMaintenance {}).await.unwrap();
    assert!(t.who().call(ListDomains { site: site.site.id }).await.unwrap().iter().all(|d| d.id != domain.id));
    let current = t.who().call(GetSite { site: site.site.id }).await.unwrap();
    t.who().call(DeleteSite { site: site.site.id, name: "Docs".into(), expected_revision: current.site.route_revision }).await.unwrap();
    t.k.as_owner().super_admin().call(RunMaintenance {}).await.unwrap();
    assert_eq!(t.who().call(GetSite { site: site.site.id }).await.unwrap_err().code, "publish.not_found");
    // The old host can be claimed again after complete cleanup; its stale rows cannot serve.
    let new = t
        .who()
        .call(CreateSite {
            operation_id: "site-after-delete-01".into(),
            name: "Docs".into(),
            slug: Some("docs".into()),
            space: t.k.space("work").await,
        })
        .await
        .unwrap();
    assert_ne!(new.site.id, site.site.id);
    t.k.wait(std::time::Duration::from_millis(87_000_000));
    t.k.as_owner().super_admin().call(RunMaintenance {}).await.unwrap();
    t.k.wait(std::time::Duration::from_millis(87_000_000));
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
}

#[tokio::test]
async fn browser_style_auto_live_promotion_and_release_preconditions() {
    let t = T::start().await;
    let site = t.create().await;
    let content = b"automatically promoted by the deployment workflow";
    let session = t
        .who()
        .api_key_named("ci")
        .call(StartDeploy {
            site: site.site.id,
            operation_id: "auto-live-start-01".into(),
            kind: "api".into(),
            files: vec![T::spec("/index.html", content)],
            manifest_hash: None,
            chunk_count: None,
            message: "From CI".into(),
            channel: None,
            promote: true,
        })
        .await
        .unwrap();
    let instruction = &session.missing[0];
    t.k.files().upload(&instruction.link, content.to_vec()).unwrap();
    t.who()
        .call(FinishUpload { site: site.site.id, upload: session.id, path: instruction.path.clone(), attempt: instruction.attempt.clone() })
        .await
        .unwrap();
    let release =
        t.who().call(FinalizeDeploy { site: site.site.id, upload: session.id, finalize_key: "auto-live-final-01".into() }).await.unwrap();
    for (_, e) in t.k.run_jobs().await {
        assert_eq!(e, None);
    }
    let ready = t.who().call(GetRelease { site: site.site.id, release: release.id }).await.unwrap();
    assert_eq!(ready.release.status, "ready");
    assert!(ready.release.promotion_applied, "{ready:?}");
    assert_eq!(t.public("docs.sites.example.test", "/").await.1, "automatically promoted by the deployment workflow");
    let details = t.who().call(GetSite { site: site.site.id }).await.unwrap();
    assert_eq!(details.site.live_release, Some(release.id));
    let stale = t
        .who()
        .call(DeleteRelease {
            site: site.site.id,
            release: release.id,
            expected_created_at: ready.release.created_at + 1,
            expected_manifest_hash: ready.release.manifest_hash.clone(),
        })
        .await;
    assert_eq!(stale.unwrap_err().code, "publish.operation_conflict");
    let in_use = t
        .who()
        .call(DeleteRelease {
            site: site.site.id,
            release: release.id,
            expected_created_at: ready.release.created_at,
            expected_manifest_hash: ready.release.manifest_hash,
        })
        .await;
    assert_eq!(in_use.unwrap_err().code, "publish.release_in_use");
}
