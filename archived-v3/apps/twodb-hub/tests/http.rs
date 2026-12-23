use std::sync::Arc;

use axum::{
    body::{Body, to_bytes},
    http::{
        Request, StatusCode,
        header::{COOKIE, SET_COOKIE},
    },
};
use base64::Engine;
use sha2::Digest;
use tower::ServiceExt;
use twodb_hub::{
    config::Config,
    server::{AppState, app},
    store::Store,
    sync::SyncService,
};

fn test_app() -> (axum::Router, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(&directory.path().join("hub.sqlite3"), vec![3; 32]).unwrap();
    let (events, _) = tokio::sync::broadcast::channel(32);
    let config = Config {
        bind: "127.0.0.1:0".into(),
        data_dir: directory.path().into(),
        public_url: "http://localhost:6531".into(),
        admin_email: "admin@example.test".into(),
        admin_password: "a-long-test-only-password".into(),
        key_secret: vec![3; 32],
        turso_upstream: None,
        default_key_overlap_seconds: 60,
    };
    let sync = Arc::new(SyncService::new(
        store.clone(),
        None,
        directory.path().join("databases"),
        events.clone(),
    ));
    (
        app(Arc::new(AppState {
            config,
            store,
            sync,
            events,
        })),
        directory,
    )
}

fn rpc(method: &str, params: serde_json::Value, cookie: Option<&str>) -> Request<Body> {
    let mut builder = Request::post("/api/rpc/v1")
        .header("content-type", "application/json")
        .header("origin", "http://localhost:6531");
    if let Some(cookie) = cookie {
        builder = builder.header(COOKIE, cookie);
        if let Some(csrf) = cookie
            .split(';')
            .find_map(|value| value.trim().strip_prefix("hub_csrf="))
        {
            builder = builder.header("x-hub-csrf", csrf);
        }
    }
    builder
        .body(Body::from(
            serde_json::to_vec(&serde_json::json!({"id":"test","method":method,"params":params}))
                .unwrap(),
        ))
        .unwrap()
}

async fn json(response: axum::response::Response) -> serde_json::Value {
    serde_json::from_slice(&to_bytes(response.into_body(), 64 * 1024).await.unwrap()).unwrap()
}

async fn response(app: &axum::Router, request: Request<Body>) -> axum::response::Response {
    app.clone().oneshot(request).await.unwrap()
}

async fn login(app: &axum::Router) -> String {
    let login = response(
        app,
        rpc(
            "auth.login",
            serde_json::json!({"email":"admin@example.test","password":"a-long-test-only-password"}),
            None,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK);
    login
        .headers()
        .get_all(SET_COOKIE)
        .iter()
        .map(|value| {
            value
                .to_str()
                .unwrap()
                .split(';')
                .next()
                .unwrap()
                .to_owned()
        })
        .collect::<Vec<_>>()
        .join("; ")
}

#[tokio::test]
async fn public_assets_and_session_lifecycle() {
    let (app, _directory) = test_app();
    let root = response(
        &app,
        Request::get("/workbenches/example")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(root.status(), StatusCode::OK);
    assert_eq!(root.headers()["content-type"], "text/html; charset=utf-8");
    let html = to_bytes(root.into_body(), 64 * 1024).await.unwrap();
    let html = std::str::from_utf8(&html).unwrap();
    let asset_path = html
        .split("src=\"/assets/")
        .nth(1)
        .and_then(|value| value.split('"').next())
        .expect("production index must reference an embedded JavaScript asset");
    let asset = response(
        &app,
        Request::get(format!("/assets/{asset_path}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(asset.status(), StatusCode::OK);
    assert_eq!(asset.headers()["content-type"], "text/javascript");
    assert_eq!(
        asset.headers()["cache-control"],
        "public, max-age=31536000, immutable"
    );
    for path in ["/api", "/api/", "/api/not-real"] {
        let missing = response(&app, Request::get(path).body(Body::empty()).unwrap()).await;
        assert_eq!(missing.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(missing.headers()["content-type"], "application/json");
        let missing = json(missing).await;
        assert_eq!(missing["error"]["code"], "not_found", "{path}");
    }
    let unauthorized = response(&app, rpc("workbenches.list", serde_json::json!({}), None)).await;
    assert_eq!(unauthorized.status(), StatusCode::UNAUTHORIZED);
    let unauthenticated = Request::post("/api/rpc/v1")
        .header("content-type", "application/json")
        .header("origin", "http://localhost:6531")
        .body(Body::from(r#"{"method":"workbenches.list","params":{}}"#))
        .unwrap();
    assert_eq!(
        response(&app, unauthenticated).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let cookie = login(&app).await;
    let session = response(
        &app,
        rpc("auth.session.get", serde_json::json!({}), Some(&cookie)),
    )
    .await;
    assert_eq!(session.status(), StatusCode::OK);
    let created = response(
        &app,
        rpc(
            "workbenches.create",
            serde_json::json!({"displayName":"Integration"}),
            Some(&cookie),
        ),
    )
    .await;
    let created = json(created).await;
    assert_eq!(created["result"]["workbench"]["displayName"], "Integration");
    let workbench_id = created["result"]["workbench"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let key = response(
        &app,
        rpc(
            "workbenches.keys.create",
            serde_json::json!({"workbenchId":workbench_id,"name":"Integration"}),
            Some(&cookie),
        ),
    )
    .await;
    let key = json(key).await;
    let api_key = key["result"]["apiKey"].as_str().unwrap().to_owned();
    let key_id = key["result"]["key"]["id"].as_str().unwrap().to_owned();
    let usage = response(
        &app,
        Request::post("/api/rpc/v1")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {api_key}"))
            .body(Body::from(
                serde_json::to_vec(&serde_json::json!({"method":"workbenches.usage.get","params":{"workbenchId":workbench_id}})).unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(usage.status(), StatusCode::OK);
    let revoked = response(
        &app,
        rpc(
            "workbenches.keys.revoke",
            serde_json::json!({"workbenchId":workbench_id,"keyId":key_id}),
            Some(&cookie),
        ),
    )
    .await;
    assert_eq!(revoked.status(), StatusCode::OK);
    let after_revoke = response(
        &app,
        Request::post("/api/rpc/v1")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {api_key}"))
            .body(Body::from(serde_json::to_vec(&serde_json::json!({"method":"resources.list","params":{"workbenchId":workbench_id}})).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(after_revoke.status(), StatusCode::UNAUTHORIZED);
    let logout = response(
        &app,
        rpc("auth.logout", serde_json::json!({}), Some(&cookie)),
    )
    .await;
    assert_eq!(logout.status(), StatusCode::OK);
    let revoked = response(
        &app,
        rpc("workbenches.list", serde_json::json!({}), Some(&cookie)),
    )
    .await;
    assert_eq!(revoked.status(), StatusCode::UNAUTHORIZED);
}

#[test]
fn schema_v1_migration_preserves_multiple_owners_and_original_keys() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("hub.sqlite3");
    let secret = vec![3; 32];
    let plaintext = "twodb_wb_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    {
        let connection = rusqlite::Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "PRAGMA foreign_keys=ON;
                 CREATE TABLE hub_schema_migration(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;",
            )
            .unwrap();
        connection
            .execute_batch(include_str!("../migrations/0001_initial.sql"))
            .unwrap();
        connection
            .execute_batch(
                "INSERT INTO hub_schema_migration(version, applied_at) VALUES (1, '2026-01-01T00:00:00Z');
                 INSERT INTO hub_workbench(id, slug, display_name, owner_user_id, status, created_at, updated_at) VALUES
                   ('wb-00000000-0000-0000-0000-000000000001', 'first', 'First', 'legacy-first', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                   ('wb-00000000-0000-0000-0000-000000000002', 'second', 'Second', 'legacy-second', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
                 INSERT INTO hub_workbench_member(workbench_id, user_id, role, created_at) VALUES
                   ('wb-00000000-0000-0000-0000-000000000001', 'legacy-first', 'owner', '2026-01-01T00:00:00Z'),
                   ('wb-00000000-0000-0000-0000-000000000002', 'legacy-second', 'owner', '2026-01-01T00:00:00Z'),
                   ('wb-00000000-0000-0000-0000-000000000001', 'legacy-member', 'member', '2026-01-01T00:00:00Z');
                 INSERT INTO hub_session(id, user_id, token_hash, expires_at, created_at) VALUES
                   ('session-old', 'legacy-session', 'old-hash', '2999-01-01T00:00:00Z', '2026-01-01T00:00:00Z');",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO hub_workbench_key(workbench_id, key_hash, prefix, generation, created_at) VALUES (?1, ?2, 'twodb_wb_01234567…', 7, '2026-01-01T00:00:00Z')",
                rusqlite::params![
                    "wb-00000000-0000-0000-0000-000000000001",
                    twodb_hub::store::hash_key(&secret, plaintext)
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO hub_workbench_key_overlap(key_hash, workbench_id, generation, expires_at) VALUES (?1, ?2, 6, '2999-01-01T00:00:00Z')",
                rusqlite::params![
                    twodb_hub::store::hash_key(&secret, "twodb_wb_1123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
                    "wb-00000000-0000-0000-0000-000000000001"
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO hub_ws_ticket(ticket_hash, workbench_id, generation, expires_at) VALUES ('old-ticket', 'wb-00000000-0000-0000-0000-000000000001', 7, '2999-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
    }
    let store = Store::open(&path, secret).unwrap();
    assert_eq!(
        store.authenticate(plaintext).unwrap().workbench_id,
        "wb-00000000-0000-0000-0000-000000000001"
    );
    drop(store);
    let connection = rusqlite::Connection::open(&path).unwrap();
    for id in [
        "legacy-first",
        "legacy-second",
        "legacy-member",
        "legacy-session",
    ] {
        let email: String = connection
            .query_row("SELECT email FROM hub_user WHERE id=?1", [id], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(email, format!("legacy-{id}@unverified.local"));
        let superadmin: bool = connection
            .query_row(
                "SELECT is_superadmin FROM hub_user WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .unwrap();
        assert!(!superadmin);
    }
    let migrated: i64 = connection
        .query_row("SELECT COUNT(*) FROM hub_schema_migration", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(migrated, 2);
    assert_eq!(
        connection
            .query_row(
                "SELECT credential_kind FROM hub_ws_ticket WHERE ticket_hash='old-ticket'",
                [],
                |row| row.get::<_, String>(0),
            )
            .unwrap(),
        "api_key"
    );
}

#[tokio::test]
async fn confidential_client_and_refresh_rotation() {
    let (app, _directory) = test_app();
    let cookie = login(&app).await;
    let created = response(
        &app,
        rpc(
            "workbenches.create",
            serde_json::json!({"displayName":"Confidential"}),
            Some(&cookie),
        ),
    )
    .await;
    let created = json(created).await;
    let workbench_id = created["result"]["workbench"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let registered = response(&app, rpc("oidc.clients.create", serde_json::json!({"name":"Server app","redirectUris":["https://server.example/callback"],"public":false}), Some(&cookie))).await;
    let registered = json(registered).await;
    let client_id = registered["result"]["client"]["clientId"]
        .as_str()
        .unwrap()
        .to_owned();
    let secret = registered["result"]["clientSecret"]
        .as_str()
        .unwrap()
        .to_owned();
    let verifier = "another-pkce-verifier-another-pkce-verifier-another-pkce";
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(sha2::Sha256::digest(verifier.as_bytes()));
    let request = serde_json::json!({"response_type":"code","client_id":client_id,"redirect_uri":"https://server.example/callback","scope":"openid profile email workbench","state":"s","code_challenge":challenge,"code_challenge_method":"S256","nonce":"n"});
    let approval = Request::post("/api/oidc/authorize/approve")
        .header("content-type", "application/json")
        .header("origin", "http://localhost:6531")
        .header("cookie", &cookie)
        .header(
            "x-hub-csrf",
            cookie
                .split(';')
                .find_map(|value| value.trim().strip_prefix("hub_csrf="))
                .unwrap(),
        )
        .body(Body::from(
            serde_json::to_vec(&serde_json::json!({"workbenchId":workbench_id,"request":request}))
                .unwrap(),
        ))
        .unwrap();
    let approval = json(response(&app, approval).await).await;
    let redirect = reqwest::Url::parse(approval["redirectUrl"].as_str().unwrap()).unwrap();
    let code = redirect
        .query_pairs()
        .find(|(key, _)| key == "code")
        .unwrap()
        .1
        .into_owned();
    let token_body = form_urlencoded::Serializer::new(String::new())
        .append_pair("grant_type", "authorization_code")
        .append_pair("redirect_uri", "https://server.example/callback")
        .append_pair("code", &code)
        .append_pair("code_verifier", verifier)
        .finish();
    let basic = base64::engine::general_purpose::STANDARD.encode(format!("{client_id}:{secret}"));
    let invalid_client = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .header(
                "authorization",
                format!(
                    "Basic {}",
                    base64::engine::general_purpose::STANDARD
                        .encode(format!("{client_id}:wrong-secret"))
                ),
            )
            .body(Body::from(token_body.clone()))
            .unwrap(),
    )
    .await;
    assert_eq!(invalid_client.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(json(invalid_client).await["error"], "invalid_client");

    let token = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .header("authorization", format!("Basic {basic}"))
            .body(Body::from(token_body.clone()))
            .unwrap(),
    )
    .await;
    assert_eq!(token.status(), StatusCode::OK);
    let token = json(token).await;
    assert_eq!(token["token_type"], "Bearer");
    assert_eq!(token["scope"], "openid profile email workbench");
    let refresh = token["refresh_token"].as_str().unwrap().to_owned();
    let refresh_body = form_urlencoded::Serializer::new(String::new())
        .append_pair("grant_type", "refresh_token")
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &secret)
        .append_pair("refresh_token", &refresh)
        .finish();
    let refreshed = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(refresh_body.clone()))
            .unwrap(),
    )
    .await;
    assert_eq!(refreshed.status(), StatusCode::OK);
    let refreshed = json(refreshed).await;
    assert_ne!(refreshed["refresh_token"], refresh);
    rusqlite::Connection::open(_directory.path().join("hub.sqlite3"))
        .unwrap()
        .execute(
            "UPDATE hub_oidc_refresh_token SET expires_at='2000-01-01T00:00:00Z' WHERE token_hash=?1",
            [twodb_hub::store::hash_key(&[3; 32], &refresh)],
        )
        .unwrap();
    let replay = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(refresh_body))
            .unwrap(),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json(replay).await["error"], "invalid_grant");
    let after_replay = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(
                form_urlencoded::Serializer::new(String::new())
                    .append_pair("grant_type", "refresh_token")
                    .append_pair("client_id", &client_id)
                    .append_pair("client_secret", &secret)
                    .append_pair(
                        "refresh_token",
                        refreshed["refresh_token"].as_str().unwrap(),
                    )
                    .finish(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(after_replay.status(), StatusCode::BAD_REQUEST);
    let denied = response(
        &app,
        Request::get("/api/oidc/userinfo")
            .header(
                "authorization",
                format!("Bearer {}", refreshed["access_token"].as_str().unwrap()),
            )
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn oidc_authorization_code_pkce_and_revocation() {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
    use sha2::Digest;

    let (app, _directory) = test_app();

    let cookie = login(&app).await;

    let created = response(
        &app,
        rpc(
            "workbenches.create",
            serde_json::json!({"displayName":"OIDC test"}),
            Some(&cookie),
        ),
    )
    .await;
    let created = json(created).await;

    let workbench_id = created["result"]["workbench"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let registered = response(
        &app,
        rpc(
            "oidc.clients.create",
            serde_json::json!({"name":"Public app","redirectUris":["https://client.example/callback"],"public":true}),
            Some(&cookie),
        ),
    )
    .await;
    let registered = json(registered).await;
    let client_id = registered["result"]["client"]["clientId"]
        .as_str()
        .unwrap()
        .to_owned();
    let verifier = "test-pkce-verifier-test-pkce-verifier-test-pkce-verifier";
    let challenge = URL_SAFE_NO_PAD.encode(sha2::Sha256::digest(verifier.as_bytes()));
    let auth = serde_json::json!({
        "response_type":"code", "client_id":client_id, "redirect_uri":"https://client.example/callback",
        "scope":"openid profile email workbench", "state":"state-123", "code_challenge":challenge,
        "code_challenge_method":"S256", "nonce":"nonce-123"
    });

    let approval = Request::post("/api/oidc/authorize/approve")
        .header("content-type", "application/json")
        .header("origin", "http://localhost:6531")
        .header("cookie", &cookie)
        .header(
            "x-hub-csrf",
            cookie
                .split(';')
                .find_map(|value| value.trim().strip_prefix("hub_csrf="))
                .unwrap(),
        )
        .body(Body::from(
            serde_json::to_vec(&serde_json::json!({"workbenchId":workbench_id,"request":auth}))
                .unwrap(),
        ))
        .unwrap();
    let approval_response = response(&app, approval).await;
    let approval = json(approval_response).await;
    let redirect = reqwest::Url::parse(approval["redirectUrl"].as_str().unwrap()).unwrap();
    assert_eq!(
        redirect.origin().ascii_serialization(),
        "https://client.example"
    );
    let code = redirect
        .query_pairs()
        .find(|(key, _)| key == "code")
        .unwrap()
        .1
        .into_owned();

    let bad_verifier = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(
                form_urlencoded::Serializer::new(String::new())
                    .append_pair("grant_type", "authorization_code")
                    .append_pair("client_id", &client_id)
                    .append_pair("redirect_uri", "https://client.example/callback")
                    .append_pair("code", &code)
                    .append_pair(
                        "code_verifier",
                        "wrong-verifier-wrong-verifier-wrong-verifier-wrong",
                    )
                    .finish(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(bad_verifier.status(), StatusCode::BAD_REQUEST);
    let wrong_client = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(
                form_urlencoded::Serializer::new(String::new())
                    .append_pair("grant_type", "authorization_code")
                    .append_pair("client_id", "twodb_app_does_not_exist")
                    .append_pair("redirect_uri", "https://client.example/callback")
                    .append_pair("code", &code)
                    .append_pair("code_verifier", verifier)
                    .finish(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(wrong_client.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(json(wrong_client).await["error"], "invalid_client");

    let token = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(
                form_urlencoded::Serializer::new(String::new())
                    .append_pair("grant_type", "authorization_code")
                    .append_pair("client_id", &client_id)
                    .append_pair("redirect_uri", "https://client.example/callback")
                    .append_pair("code", &code)
                    .append_pair("code_verifier", verifier)
                    .finish(),
            ))
            .unwrap(),
    )
    .await;
    let status = token.status();
    let token = json(token).await;
    assert_eq!(status, StatusCode::OK, "{token:?}");

    let jwks = response(
        &app,
        Request::get("/api/oidc/jwks.json")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let jwks: jsonwebtoken::jwk::JwkSet =
        serde_json::from_slice(&to_bytes(jwks.into_body(), 64 * 1024).await.unwrap()).unwrap();
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_audience(std::slice::from_ref(&client_id));
    validation.set_issuer(&["http://localhost:6531"]);
    let claims = decode::<serde_json::Value>(
        token["id_token"].as_str().unwrap(),
        &DecodingKey::from_jwk(&jwks.keys[0]).unwrap(),
        &validation,
    )
    .unwrap();
    assert_eq!(claims.claims["nonce"], "nonce-123");
    assert_eq!(claims.claims["twodb:workbench"]["id"], workbench_id);
    let granted = response(
        &app,
        Request::post("/api/rpc/v1")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", token["access_token"].as_str().unwrap()))
            .body(Body::from(serde_json::to_vec(&serde_json::json!({"method":"resources.list","params":{"workbenchId":workbench_id}})).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(granted.status(), StatusCode::OK);
    let forbidden = response(
        &app,
        Request::post("/api/rpc/v1")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", token["access_token"].as_str().unwrap()))
            .body(Body::from(serde_json::to_vec(&serde_json::json!({"method":"workbenches.keys.create","params":{"workbenchId":workbench_id,"name":"Not allowed"}})).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::UNAUTHORIZED);
    let access = token["access_token"].as_str().unwrap();
    let userinfo = response(
        &app,
        Request::get("/api/oidc/userinfo")
            .header("authorization", format!("Bearer {access}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let status = userinfo.status();
    let info = json(userinfo).await;
    assert_eq!(status, StatusCode::OK, "{info:?}");
    assert_eq!(info["workbench"]["id"], workbench_id);
    let replay = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(format!("grant_type=authorization_code&client_id={client_id}&redirect_uri=https%3A%2F%2Fclient.example%2Fcallback&code={code}&code_verifier={verifier}")))
            .unwrap(),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::BAD_REQUEST);
    let revoked = response(
        &app,
        rpc(
            "oidc.grants.revoke",
            serde_json::json!({"clientId":client_id,"workbenchId":workbench_id}),
            Some(&cookie),
        ),
    )
    .await;
    assert_eq!(revoked.status(), StatusCode::OK);
    let denied = response(
        &app,
        Request::get("/api/oidc/userinfo")
            .header("authorization", format!("Bearer {access}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
    let refresh = token["refresh_token"].as_str().unwrap();
    let expired = response(
        &app,
        Request::post("/api/oidc/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(
                form_urlencoded::Serializer::new(String::new())
                    .append_pair("grant_type", "refresh_token")
                    .append_pair("client_id", &client_id)
                    .append_pair("refresh_token", refresh)
                    .finish(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(expired.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn oidc_rejects_unregistered_redirect_and_invalid_pkce() {
    let (app, _directory) = test_app();
    let cookie = login(&app).await;
    let registered = response(
        &app,
        rpc(
            "oidc.clients.create",
            serde_json::json!({"name":"Redirect checks","redirectUris":["https://client.example/callback"],"public":true}),
            Some(&cookie),
        ),
    )
    .await;
    let registered = json(registered).await;
    let client_id = registered["result"]["client"]["clientId"].as_str().unwrap();
    let common = format!(
        "response_type=code&client_id={client_id}&scope=openid%20workbench&code_challenge=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&code_challenge_method=S256"
    );
    for query in [
        format!("{common}&redirect_uri=https://attacker.example/callback"),
        format!(
            "response_type=code&client_id={client_id}&redirect_uri=https://client.example/callback&scope=openid%20workbench&code_challenge=short&code_challenge_method=S256"
        ),
        format!(
            "response_type=code&client_id={client_id}&redirect_uri=https://client.example/callback&scope=openid%20workbench&code_challenge=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&code_challenge_method=plain"
        ),
    ] {
        let response = response(
            &app,
            Request::get(format!("/api/oidc/authorize?{query}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(response.headers()["cache-control"], "no-store");
        assert!(!response.headers().contains_key("location"));
        assert_eq!(json(response).await["error"], "invalid_request");
    }
}

#[tokio::test]
async fn cookie_rpc_requires_hub_origin() {
    let (app, _directory) = test_app();
    let cookie = login(&app).await;
    let request = Request::post("/api/rpc/v1")
        .header("content-type", "application/json")
        .header("origin", "https://attacker.example")
        .header("cookie", &cookie)
        .body(Body::from(r#"{"method":"workbenches.list","params":{}}"#))
        .unwrap();
    assert_eq!(
        response(&app, request).await.status(),
        StatusCode::FORBIDDEN
    );
    let request = Request::post("/api/rpc/v1")
        .header("content-type", "application/json")
        .header("origin", "http://localhost:6531")
        .header("cookie", cookie)
        .body(Body::from(r#"{"method":"workbenches.list","params":{}}"#))
        .unwrap();
    assert_eq!(
        response(&app, request).await.status(),
        StatusCode::FORBIDDEN
    );
}
