//! A server with the page, and a made-up login provider.
#![allow(dead_code)]
use axum::{
    Form, Json, Router,
    extract::{Query, State},
    response::Redirect,
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use openidconnect::{
    Audience, EmptyAdditionalClaims, EmptyExtraTokenFields, EndUserEmail, EndUserName, IssuerUrl, JsonWebKeyId, LocalizedClaim, Nonce, PrivateSigningKey, StandardClaims,
    SubjectIdentifier,
    core::{CoreEdDsaPrivateSigningKey, CoreIdToken, CoreIdTokenClaims, CoreJwsSigningAlgorithm},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tempfile::TempDir;
use tokio::net::TcpListener;
use twodb_identity::Identity;
use twodb_signin::{Provider, Settings, SignInPage, routes};
use twodb_workspace::{Keys, Tables, Workspaces};

/// What the provider does. Tests change it to do wrong things.
#[derive(Clone)]
pub struct Fake {
    pub issuer: String,
    pub subject: String,
    pub email: Option<(String, bool)>,
    /// In the ID token, or only in the user info.
    pub in_token: bool,
    pub nonce: Option<String>,
    pub audience: String,
    pub token_issuer: Option<String>,
    pub expired: bool,
    pub other_key: bool,
    pub none: bool,
    /// From the last visit: challenge and nonce.
    seen: (String, String),
}
pub type Shared = Arc<Mutex<Fake>>;

fn key(n: u8) -> CoreEdDsaPrivateSigningKey {
    let der = [&[0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x70, 4, 0x22, 4, 0x20][..], &[n; 32]].concat();
    let pem = format!("-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n", base64::engine::general_purpose::STANDARD.encode(der));
    CoreEdDsaPrivateSigningKey::from_ed25519_pem(&pem, Some(JsonWebKeyId::new("k".into()))).unwrap()
}
async fn authorize(State(f): State<Shared>, Query(q): Query<HashMap<String, String>>) -> Redirect {
    assert_eq!((&*q["response_type"], &*q["code_challenge_method"], &*q["client_id"]), ("code", "S256", "twodb"));
    f.lock().unwrap().seen = (q["code_challenge"].clone(), q["nonce"].clone());
    Redirect::to(&format!("{}?code=good&state={}", q["redirect_uri"], q["state"]))
}
async fn token(State(f): State<Shared>, Form(q): Form<HashMap<String, String>>) -> Json<Value> {
    let f = f.lock().unwrap().clone();
    if q["code"] != "good" || URL_SAFE_NO_PAD.encode(Sha256::digest(&q["code_verifier"])) != f.seen.0 {
        return Json(json!({ "error": "invalid_grant" }));
    }
    let now: chrono::DateTime<chrono::Utc> = SystemTime::now().into();
    let mut standard = StandardClaims::new(SubjectIdentifier::new(f.subject.clone()));
    let mut name = LocalizedClaim::new();
    name.insert(None, EndUserName::new("Asha".into()));
    standard = standard.set_name(Some(name));
    if let Some((email, verified)) = f.email.clone().filter(|_| f.in_token) {
        standard = standard.set_email(Some(EndUserEmail::new(email))).set_email_verified(Some(verified));
    }
    let until = if f.expired { now - Duration::from_secs(600) } else { now + Duration::from_secs(600) };
    let issuer = IssuerUrl::new(f.token_issuer.unwrap_or(f.issuer)).unwrap();
    let claims = CoreIdTokenClaims::new(issuer, vec![Audience::new(f.audience)], until, now, standard, EmptyAdditionalClaims {}).set_nonce(Some(Nonce::new(f.nonce.unwrap_or(f.seen.1))));
    let id = CoreIdToken::new(claims, &key(if f.other_key { 2 } else { 1 }), CoreJwsSigningAlgorithm::EdDsa, None, None).unwrap();
    let _ = EmptyExtraTokenFields {};
    let mut id = id.to_string();
    if f.none {
        let body = id.split('.').nth(1).unwrap().to_string();
        id = format!("{}.{body}.", URL_SAFE_NO_PAD.encode(r#"{"alg":"none"}"#));
    }
    Json(json!({ "access_token": "a", "token_type": "Bearer", "id_token": id }))
}
async fn info(State(f): State<Shared>) -> Json<Value> {
    let f = f.lock().unwrap().clone();
    let email = f.email.unwrap_or_default();
    Json(json!({ "sub": f.subject, "name": "Asha", "email": email.0, "email_verified": email.1 }))
}

async fn fake_provider() -> Shared {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let issuer = format!("http://localhost:{}", listener.local_addr().unwrap().port());
    let fake = Fake {
        issuer: issuer.clone(),
        subject: "7".into(),
        email: Some(("asha@example.com".into(), true)),
        in_token: true,
        nonce: None,
        audience: "twodb".into(),
        token_issuer: None,
        expired: false,
        other_key: false,
        none: false,
        seen: Default::default(),
    };
    let about = json!({
        "issuer": issuer, "authorization_endpoint": format!("{issuer}/authorize"), "token_endpoint": format!("{issuer}/token"),
        "userinfo_endpoint": format!("{issuer}/info"), "jwks_uri": format!("{issuer}/keys"), "response_types_supported": ["code"],
        "subject_types_supported": ["public"], "id_token_signing_alg_values_supported": ["EdDSA"],
    });
    let keys = json!({ "keys": [key(1).as_verification_key()] });
    let fake = Arc::new(Mutex::new(fake));
    let app = Router::new()
        .route("/.well-known/openid-configuration", get(|| async { Json(about) }))
        .route("/keys", get(|| async { Json(keys) }))
        .route("/authorize", get(authorize))
        .route("/token", post(token))
        .route("/info", get(info))
        .with_state(fake.clone());
    tokio::spawn(async { axum::serve(listener, app).await.unwrap() });
    fake
}

pub struct Server {
    pub url: String,
    pub identity: Identity,
    pub fake: Shared,
    _folder: TempDir,
}
pub async fn server(rule: &str) -> Server {
    let folder = tempfile::tempdir().unwrap();
    let workspaces = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
    let identity = Identity::open(workspaces, rule.parse().unwrap()).await.unwrap();
    let fake = fake_provider().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://localhost:{}", listener.local_addr().unwrap().port());
    let issuer = fake.lock().unwrap().issuer.clone();
    let provider = Provider { id: "fake".into(), name: "Fake".into(), issuer, client_id: "twodb".into(), client_secret: "s".into() };
    let settings = Settings { public_url: url.clone(), providers: vec![provider], apps: vec!["twodb://signed-in".into()] };
    let page = SignInPage::new(identity.clone(), settings).unwrap();
    tokio::spawn(async { axum::serve(listener, routes(Arc::new(page))).await.unwrap() });
    Server { url, identity, fake, _folder: folder }
}
pub fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}
