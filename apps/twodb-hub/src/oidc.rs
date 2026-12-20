use std::{sync::Arc, time::Duration};

use axum_extra::extract::cookie::Cookie;

use axum::{
    Json, Router,
    extract::{Form, Query, State, rejection::QueryRejection},
    http::{HeaderMap, StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use rsa::{
    PrivateKey, PublicKey,
    pkcs8::{DecodePrivateKey, DecodePublicKey, EncodePrivateKey, EncodePublicKey},
    traits::PublicKeyParts,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::Digest;

use crate::{
    error::{HubError, HubResult},
    identity::{User, expiry, random_secret},
    rpc::require_browser_user,
    server::AppState,
    store::{Principal, Store, hash_key, new_id, now},
};

const ACCESS_TOKEN_LIFETIME: Duration = std::time::Duration::from_secs(3600);
const REFRESH_TOKEN_LIFETIME: Duration = std::time::Duration::from_secs(30 * 24 * 3600);

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/.well-known/openid-configuration", get(discovery))
        .route("/api/oidc/jwks.json", get(jwks))
        .route("/api/oidc/authorize", get(authorize))
        .route("/api/oidc/token", post(token))
        .route("/api/oidc/userinfo", get(userinfo).post(userinfo))
        .route("/api/oidc/revoke", post(revoke))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub id: String,
    pub name: String,
    pub client_id: String,
    pub redirect_uris: Vec<String>,
    pub logo_uri: Option<String>,
    pub client_type: String,
    pub has_secret: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedClient {
    pub client: Client,
    pub client_secret: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    pub user_id: String,
    pub client_id: String,
    pub workbench_id: String,
    pub scopes: String,
    pub created_at: String,
    pub updated_at: String,
    pub revoked_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SigningKey {
    pub id: String,
    private_pem: String,
    public_pem: String,
}

#[derive(Serialize)]
struct IdClaims {
    iss: String,
    sub: String,
    aud: String,
    exp: i64,
    iat: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    nonce: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    email_verified: Option<bool>,
    #[serde(rename = "twodb:workbench")]
    workbench: Value,
    at_hash: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct AuthorizeQuery {
    response_type: String,
    client_id: String,
    redirect_uri: String,
    scope: String,
    state: Option<String>,
    code_challenge: String,
    code_challenge_method: String,
    nonce: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TokenForm {
    grant_type: String,
    code: Option<String>,
    redirect_uri: Option<String>,
    client_id: Option<String>,
    client_secret: Option<String>,
    code_verifier: Option<String>,
    refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RevokeForm {
    token: String,
    client_id: Option<String>,
    client_secret: Option<String>,
}

#[derive(Debug, Clone)]
struct CodeGrant {
    user_id: String,
    workbench_id: String,
    scopes: String,
    nonce: Option<String>,
}

impl Store {
    pub fn oidc_signing_key(&self) -> HubResult<SigningKey> {
        let connection = self.connection()?;
        if let Some(key) = connection
            .query_row(
                "SELECT id, private_key_pkcs8_pem, public_key_pkcs8_pem FROM hub_oidc_signing_key ORDER BY created_at LIMIT 1",
                [],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)),
            )
            .optional()?
        {
            return Ok(SigningKey { id: key.0, private_pem: key.1, public_pem: key.2 });
        }
        drop(connection);
        // Key generation can be slow. It happens outside the SQLite lock and is
        // still inserted atomically, so simultaneous startups select one key.
        let private = PrivateKey::new(&mut rand::rng(), 2048).map_err(HubError::internal_error)?;
        let public = PublicKey::from(&private);
        let private_pem = private
            .to_pkcs8_pem(rsa::pkcs8::LineEnding::LF)
            .map_err(HubError::internal_error)?
            .to_string();
        let public_pem = public
            .to_public_key_pem(rsa::pkcs8::LineEnding::LF)
            .map_err(HubError::internal_error)?;
        let id = new_id("sig");
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO hub_oidc_signing_key(id, private_key_pkcs8_pem, public_key_pkcs8_pem, created_at) SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM hub_oidc_signing_key)",
            params![id, private_pem, public_pem, now()],
        )?;
        let key = transaction.query_row(
            "SELECT id, private_key_pkcs8_pem, public_key_pkcs8_pem FROM hub_oidc_signing_key ORDER BY created_at LIMIT 1",
            [],
            |row| Ok(SigningKey { id: row.get(0)?, private_pem: row.get(1)?, public_pem: row.get(2)? }),
        )?;
        transaction.commit()?;
        Ok(key)
    }

    pub fn create_oidc_client(
        &self,
        owner: &User,
        name: &str,
        redirect_uris: Vec<String>,
        logo_uri: Option<String>,
        public: bool,
    ) -> HubResult<CreatedClient> {
        let name = validate_client_name(name)?;
        let redirect_uris = validate_redirects(redirect_uris)?;
        if let Some(logo_uri) = &logo_uri {
            validate_https_or_loopback(logo_uri, "Logo URI")?;
        }
        let client_id = format!(
            "twodb_app_{}",
            URL_SAFE_NO_PAD.encode(rand::RngExt::random::<[u8; 18]>(&mut rand::rng()))
        );
        let secret = (!public).then(|| random_secret("twodb_client_"));
        let id = new_id("client");
        let timestamp = now();
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO hub_oidc_client(id, owner_user_id, name, client_id, secret_hash, redirect_uris_json, logo_uri, client_type, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![id, owner.id, name, client_id, secret.as_ref().map(|secret| hash_key(&self.key_secret, secret)), serde_json::to_string(&redirect_uris).map_err(HubError::internal_error)?, logo_uri, if public { "public" } else { "confidential" }, timestamp],
        )?;
        let client = transaction.query_row(
            "SELECT * FROM hub_oidc_client WHERE client_id=?1",
            params![client_id],
            client_from_row,
        )?;
        transaction.commit()?;
        Ok(CreatedClient {
            client,
            client_secret: secret,
        })
    }

    pub fn list_oidc_clients(&self, owner: &User) -> HubResult<Vec<Client>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare("SELECT * FROM hub_oidc_client WHERE owner_user_id=?1 AND status='active' ORDER BY created_at DESC")?;
        Ok(statement
            .query_map(params![owner.id], client_from_row)?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn oidc_client_for_user(&self, owner: &User, client_id: &str) -> HubResult<Client> {
        self.require_client_owner(owner, client_id)?;
        self.oidc_client(client_id)
    }

    pub fn oidc_client(&self, client_id: &str) -> HubResult<Client> {
        self.connection()?
            .query_row(
                "SELECT * FROM hub_oidc_client WHERE client_id=?1 AND status='active'",
                params![client_id],
                client_from_row,
            )
            .optional()?
            .ok_or_else(|| HubError::invalid_input("Unknown OAuth client"))
    }

    pub fn rotate_oidc_secret(&self, owner: &User, client_id: &str) -> HubResult<CreatedClient> {
        self.require_client_owner(owner, client_id)?;
        let client = self.oidc_client(client_id)?;
        if client.client_type != "confidential" {
            return Err(HubError::invalid_input(
                "Public OIDC clients do not have secrets",
            ));
        }
        let secret = random_secret("twodb_client_");
        self.connection()?.execute(
            "UPDATE hub_oidc_client SET secret_hash=?2, updated_at=?3 WHERE client_id=?1",
            params![client_id, hash_key(&self.key_secret, &secret), now()],
        )?;
        Ok(CreatedClient {
            client,
            client_secret: Some(secret),
        })
    }

    pub fn delete_oidc_client(&self, owner: &User, client_id: &str) -> HubResult<()> {
        self.require_client_owner(owner, client_id)?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "UPDATE hub_oidc_client SET status='revoked', updated_at=?2 WHERE client_id=?1",
            params![client_id, now()],
        )?;
        revoke_client_tokens(&transaction, client_id)?;
        transaction.commit()?;
        Ok(())
    }

    fn require_client_owner(&self, owner: &User, client_id: &str) -> HubResult<()> {
        let owned: Option<bool> = self.connection()?
            .query_row("SELECT 1 FROM hub_oidc_client WHERE client_id=?1 AND owner_user_id=?2 AND status='active'", params![client_id, owner.id], |row| row.get(0))
            .optional()?;
        if owned != Some(true) {
            return Err(HubError::not_found("OIDC application not found"));
        }
        Ok(())
    }

    pub fn create_authorization_code(
        &self,
        user: &User,
        query: AuthorizeQuery,
        workbench_id: &str,
    ) -> HubResult<String> {
        validate_authorize_request(self, &query)?;
        self.user_workbench_role(&user.id, workbench_id)?;
        let code = random_secret("hub_code_");
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO hub_oidc_authorization_code(id, code_hash, client_id, user_id, workbench_id, redirect_uri, scopes, code_challenge, nonce, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![new_id("code"), hash_key(&self.key_secret, &code), query.client_id, user.id, workbench_id, query.redirect_uri, normalize_scopes(&query.scope)?, query.code_challenge, query.nonce, expiry(time::Duration::seconds(300))?, now()],
        )?;
        transaction.execute(
            "INSERT INTO hub_oidc_consent(user_id, client_id, workbench_id, scopes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT(user_id, client_id, workbench_id) DO UPDATE SET scopes=excluded.scopes, updated_at=excluded.updated_at, revoked_at=NULL",
            params![user.id, query.client_id, workbench_id, normalize_scopes(&query.scope)?, now()],
        )?;
        transaction.commit()?;
        let mut redirect =
            reqwest::Url::parse(&query.redirect_uri).map_err(HubError::internal_error)?;
        redirect.query_pairs_mut().append_pair("code", &code);
        if let Some(state) = query.state {
            redirect.query_pairs_mut().append_pair("state", &state);
        }
        Ok(redirect.into())
    }

    pub fn oidc_consents(&self, user_id: &str) -> HubResult<Vec<Grant>> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare("SELECT * FROM hub_oidc_consent WHERE user_id=?1 ORDER BY updated_at DESC")?;
        Ok(statement
            .query_map(params![user_id], grant_from_row)?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn revoke_oidc_grant(
        &self,
        user: &User,
        client_id: &str,
        workbench_id: &str,
    ) -> HubResult<()> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "UPDATE hub_oidc_consent SET revoked_at=?4, updated_at=?4 WHERE user_id=?1 AND client_id=?2 AND workbench_id=?3",
            params![user.id, client_id, workbench_id, now()],
        )?;
        revoke_grant_tokens(&transaction, &user.id, client_id, Some(workbench_id))?;
        transaction.commit()?;
        Ok(())
    }

    pub fn oidc_userinfo(&self, presented: &str) -> HubResult<Value> {
        let connection = self.connection()?;
        let mut value = connection
            .query_row(
                "SELECT u.id, u.email, w.id, w.slug, w.display_name, m.role, t.scopes FROM hub_oidc_access_token t JOIN hub_user u ON u.id=t.user_id AND u.status='active' JOIN hub_workbench w ON w.id=t.workbench_id AND w.status='active' JOIN hub_workbench_member m ON m.workbench_id=t.workbench_id AND m.user_id=t.user_id JOIN hub_oidc_client c ON c.client_id=t.client_id AND c.status='active' JOIN hub_oidc_consent o ON o.user_id=t.user_id AND o.client_id=t.client_id AND o.workbench_id=t.workbench_id AND o.revoked_at IS NULL WHERE t.token_hash=?1 AND t.revoked_at IS NULL AND t.expires_at > ?2",
                params![hash_key(&self.key_secret, presented), now()],
                |row| {
                    Ok(json!({
                        "sub": row.get::<_, String>(0)?,
                        "email": row.get::<_, String>(1)?,
                        "email_verified": false,
                        "workbench": {"id": row.get::<_, String>(2)?, "slug": row.get::<_, String>(3)?, "displayName": row.get::<_, String>(4)?, "role": row.get::<_, String>(5)?},
                        "scope": row.get::<_, String>(6)?,
                    }))
                },
            )
            .optional()?
            .ok_or_else(|| HubError::unauthenticated("The access token is invalid, revoked or expired"))?;
        if !value["scope"]
            .as_str()
            .unwrap_or_default()
            .split_ascii_whitespace()
            .any(|scope| scope == "email")
        {
            value
                .as_object_mut()
                .expect("userinfo object")
                .remove("email");
            value
                .as_object_mut()
                .expect("userinfo object")
                .remove("email_verified");
        }
        value
            .as_object_mut()
            .expect("userinfo object")
            .remove("scope");
        Ok(value)
    }

    pub fn authenticate_oidc_access(&self, presented: &str) -> HubResult<Principal> {
        if !presented.starts_with("hub_at_") {
            return Err(HubError::unauthenticated("A Hub access token is required"));
        }
        let hash = hash_key(&self.key_secret, presented);
        let connection = self.connection()?;
        let granted: Option<(String, String)> = connection.query_row(
            "SELECT t.workbench_id, t.scopes FROM hub_oidc_access_token t JOIN hub_oidc_client c ON c.client_id=t.client_id JOIN hub_user u ON u.id=t.user_id JOIN hub_oidc_consent o ON o.user_id=t.user_id AND o.client_id=t.client_id AND o.workbench_id=t.workbench_id JOIN hub_workbench_member m ON m.workbench_id=t.workbench_id AND m.user_id=t.user_id JOIN hub_workbench w ON w.id=t.workbench_id WHERE t.token_hash=?1 AND t.revoked_at IS NULL AND t.expires_at > ?2 AND c.status='active' AND u.status='active' AND o.revoked_at IS NULL AND w.status='active'",
            params![hash, now()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).optional()?;
        let Some((workbench_id, scopes)) = granted else {
            return Err(HubError::unauthenticated(
                "The access token is invalid, revoked or expired",
            ));
        };
        if !scopes
            .split_ascii_whitespace()
            .any(|scope| scope == "workbench")
        {
            return Err(HubError::permission_denied(
                "The access token has no workbench grant",
            ));
        }
        Ok(Principal {
            workbench_id,
            generation: 0,
            credential: crate::store::CredentialKind::OidcAccessToken,
            token_hash: Some(hash),
            user_id: None,
        })
    }
}

use rusqlite::{Connection, OptionalExtension, params};

fn client_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Client> {
    let redirect_uris_json: String = row.get("redirect_uris_json")?;
    Ok(Client {
        id: row.get("id")?,
        name: row.get("name")?,
        client_id: row.get("client_id")?,
        redirect_uris: serde_json::from_str(&redirect_uris_json).unwrap_or_default(),
        logo_uri: row.get("logo_uri")?,
        client_type: row.get("client_type")?,
        has_secret: row.get::<_, Option<String>>("secret_hash")?.is_some(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn grant_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Grant> {
    Ok(Grant {
        user_id: row.get("user_id")?,
        client_id: row.get("client_id")?,
        workbench_id: row.get("workbench_id")?,
        scopes: row.get("scopes")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        revoked_at: row.get("revoked_at")?,
    })
}

fn revoke_grant_tokens(
    connection: &Connection,
    user_id: &str,
    client_id: &str,
    workbench_id: Option<&str>,
) -> HubResult<()> {
    let workbench = workbench_id.unwrap_or("");
    if !workbench.is_empty() {
        connection.execute(
            "UPDATE hub_oidc_consent SET revoked_at=?4, updated_at=?4 WHERE user_id=?1 AND client_id=?2 AND workbench_id=?3",
            params![user_id, client_id, workbench, now()],
        )?;
    }
    connection.execute(
        "UPDATE hub_oidc_access_token SET revoked_at=?4 WHERE user_id=?1 AND client_id=?2 AND (?3='' OR workbench_id=?3) AND revoked_at IS NULL",
        params![user_id, client_id, workbench, now()],
    )?;
    connection.execute(
        "UPDATE hub_oidc_refresh_token SET revoked_at=?4 WHERE user_id=?1 AND client_id=?2 AND (?3='' OR workbench_id=?3) AND revoked_at IS NULL",
        params![user_id, client_id, workbench, now()],
    )?;
    Ok(())
}

fn revoke_client_tokens(connection: &Connection, client_id: &str) -> HubResult<()> {
    connection.execute(
        "UPDATE hub_oidc_access_token SET revoked_at=?2 WHERE client_id=?1 AND revoked_at IS NULL",
        params![client_id, now()],
    )?;
    connection.execute(
        "UPDATE hub_oidc_refresh_token SET revoked_at=?2 WHERE client_id=?1 AND revoked_at IS NULL",
        params![client_id, now()],
    )?;
    Ok(())
}

fn validate_client_name(name: &str) -> HubResult<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(HubError::invalid_input(
            "Application name must contain between 1 and 80 printable characters",
        ));
    }
    Ok(name)
}

fn validate_https_or_loopback(uri: &str, field: &str) -> HubResult<reqwest::Url> {
    let parsed = reqwest::Url::parse(uri)
        .map_err(|_| HubError::invalid_input(format!("{field} must be an absolute HTTP(S) URL")))?;
    let loopback = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && loopback) {
        return Err(HubError::invalid_input(format!(
            "{field} must use HTTPS, except for loopback development"
        )));
    }
    if parsed.fragment().is_some() || parsed.query().is_some() {
        return Err(HubError::invalid_input(format!(
            "{field} cannot contain a query or fragment"
        )));
    }
    Ok(parsed)
}

fn validate_redirects(redirect_uris: Vec<String>) -> HubResult<Vec<String>> {
    if redirect_uris.is_empty() || redirect_uris.len() > 10 {
        return Err(HubError::invalid_input(
            "Provide between 1 and 10 redirect URIs",
        ));
    }
    redirect_uris
        .into_iter()
        .map(|uri| {
            let uri = uri.trim().to_owned();
            if uri.contains('*') {
                return Err(HubError::invalid_input(
                    "Wildcard redirect URIs are not allowed",
                ));
            }
            validate_https_or_loopback(&uri, "Redirect URI")?;
            Ok(uri)
        })
        .collect()
}

fn normalize_scopes(scopes: &str) -> HubResult<String> {
    let mut normalized = Vec::new();
    for scope in scopes.split_ascii_whitespace() {
        if !matches!(scope, "openid" | "profile" | "email" | "workbench") {
            return Err(HubError::invalid_input(
                "Supported scopes are openid, profile, email and workbench",
            ));
        }
        if !normalized.contains(&scope) {
            normalized.push(scope);
        }
    }
    if !normalized.contains(&"openid") || !normalized.contains(&"workbench") {
        return Err(HubError::invalid_input(
            "The openid and workbench scopes are required",
        ));
    }
    Ok(normalized.join(" "))
}

fn validate_authorize_request(store: &Store, query: &AuthorizeQuery) -> HubResult<Client> {
    if query.response_type != "code"
        || query.code_challenge_method != "S256"
        || query.code_challenge.len() < 43
        || query.code_challenge.len() > 128
        || !query
            .code_challenge
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
    {
        return Err(HubError::invalid_input(
            "Authorization code flow with S256 PKCE is required",
        ));
    }
    let client = store.oidc_client(&query.client_id)?;
    if !client.redirect_uris.contains(&query.redirect_uri) {
        return Err(HubError::invalid_input(
            "Redirect URI is not registered for this application",
        ));
    }
    normalize_scopes(&query.scope)?;
    Ok(client)
}

async fn discovery(State(state): State<Arc<AppState>>) -> Json<Value> {
    let issuer = state.config.public_url.clone();
    Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/api/oidc/authorize"),
        "token_endpoint": format!("{issuer}/api/oidc/token"),
        "userinfo_endpoint": format!("{issuer}/api/oidc/userinfo"),
        "jwks_uri": format!("{issuer}/api/oidc/jwks.json"),
        "revocation_endpoint": format!("{issuer}/api/oidc/revoke"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "subject_types_supported": ["public"],
        "id_token_signing_alg_values_supported": ["RS256"],
        "scopes_supported": ["openid", "profile", "email", "workbench"],
        "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post", "none"],
        "code_challenge_methods_supported": ["S256"],
        "claims_supported": ["iss", "sub", "aud", "exp", "iat", "nonce", "email", "email_verified", "twodb:workbench"]
    }))
}

async fn jwks(State(state): State<Arc<AppState>>) -> HubResult<Response> {
    let key = state.store.oidc_signing_key()?;
    let public =
        PublicKey::from_public_key_pem(&key.public_pem).map_err(HubError::internal_error)?;
    let jwk = json!({"keys": [{"kty": "RSA", "use": "sig", "alg": "RS256", "kid": key.id, "n": URL_SAFE_NO_PAD.encode(public.n().to_be_bytes()), "e": URL_SAFE_NO_PAD.encode(public.e().to_be_bytes())}]});
    Ok(([(CACHE_CONTROL, "public, max-age=300")], Json(jwk)).into_response())
}

async fn authorize(
    State(state): State<Arc<AppState>>,
    query: Result<Query<AuthorizeQuery>, QueryRejection>,
) -> Response {
    let Query(query) = match query {
        Ok(query) => query,
        Err(error) => {
            return oauth_error(
                "invalid_request",
                &format!("Invalid authorization request: {}", error.body_text()),
                StatusCode::BAD_REQUEST,
            );
        }
    };
    match validate_authorize_request(&state.store, &query) {
        Ok(_) => Redirect::to(&format!(
            "/authorize?{}",
            serde_urlencoded::to_string(query).unwrap_or_default()
        ))
        .into_response(),
        Err(error) => oauth_error(
            "invalid_request",
            &error.to_string(),
            StatusCode::BAD_REQUEST,
        ),
    }
}

pub async fn approve(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<Approval>,
) -> Response {
    let result = (|| {
        require_same_origin(&state, &headers)?;
        let csrf = headers
            .get("x-hub-csrf")
            .and_then(|value| value.to_str().ok());
        if csrf.is_none()
            || !crate::rpc::constant_time_eq(
                csrf.unwrap_or_default().as_bytes(),
                csrf_cookie(&headers).unwrap_or_default().as_bytes(),
            )
        {
            return Err(HubError::permission_denied("Invalid CSRF token"));
        }
        let user = require_browser_user(&headers, &state.store)?;
        let redirect =
            state
                .store
                .create_authorization_code(&user, input.request, &input.workbench_id)?;
        Ok(Json(json!({"redirectUrl": redirect})).into_response())
    })();
    result.unwrap_or_else(|error: HubError| error.into_response())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Approval {
    pub workbench_id: String,
    pub request: AuthorizeQuery,
}

async fn token(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(form): Form<TokenForm>,
) -> Response {
    let credentials = match client_credentials(
        &headers,
        form.client_id.as_deref(),
        form.client_secret.as_deref(),
    ) {
        Ok(credentials) => credentials,
        Err(error) => {
            return oauth_error(
                "invalid_client",
                &error.to_string(),
                StatusCode::UNAUTHORIZED,
            );
        }
    };
    let client = match authenticate_client(&state.store, &credentials) {
        Ok(client) => client,
        Err(error) => {
            return oauth_error(
                "invalid_client",
                &error.to_string(),
                StatusCode::UNAUTHORIZED,
            );
        }
    };
    match form.grant_type.as_str() {
        "authorization_code" => match exchange_code(&state, &client, &form).await {
            Ok(response) => token_response(response),
            Err(error) => oauth_error("invalid_grant", &error.to_string(), StatusCode::BAD_REQUEST),
        },
        "refresh_token" => match refresh(&state, &client, &form) {
            Ok(response) => token_response(response),
            Err(error) => oauth_error("invalid_grant", &error.to_string(), StatusCode::BAD_REQUEST),
        },
        _ => oauth_error(
            "unsupported_grant_type",
            "Only authorization_code and refresh_token are supported",
            StatusCode::BAD_REQUEST,
        ),
    }
}

type ClientCredentials = (String, Option<String>);

fn client_credentials(
    headers: &HeaderMap,
    form_id: Option<&str>,
    form_secret: Option<&str>,
) -> HubResult<ClientCredentials> {
    if let Some(value) = headers.get(axum::http::header::AUTHORIZATION) {
        let value = value
            .to_str()
            .map_err(|_| HubError::unauthenticated("Invalid client authorization"))?;
        if form_id.is_some() || form_secret.is_some() {
            return Err(HubError::unauthenticated(
                "Use one client authentication method",
            ));
        }
        if let Some(encoded) = value.strip_prefix("Basic ") {
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .map_err(|_| HubError::unauthenticated("Invalid client authorization"))?;
            let decoded = String::from_utf8(decoded)
                .map_err(|_| HubError::unauthenticated("Invalid client authorization"))?;
            let (id, secret) = decoded
                .split_once(':')
                .ok_or_else(|| HubError::unauthenticated("Invalid client authorization"))?;
            let decode = |value: &str| {
                percent_encoding::percent_decode_str(value)
                    .decode_utf8()
                    .map(|value| value.into_owned())
                    .map_err(|_| HubError::unauthenticated("Invalid client authorization"))
            };
            return Ok((decode(id)?, Some(decode(secret)?)));
        }
    }
    let id = form_id.ok_or_else(|| HubError::unauthenticated("client_id is required"))?;
    Ok((id.to_owned(), form_secret.map(str::to_owned)))
}

fn csrf_cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .filter_map(|part| Cookie::parse(part.trim().to_owned()).ok())
        .find(|cookie| cookie.name() == "hub_csrf")
        .map(|cookie| cookie.value().to_owned())
}

fn authenticate_client(store: &Store, credentials: &ClientCredentials) -> HubResult<Client> {
    let client = store.oidc_client(&credentials.0)?;
    match (client.client_type.as_str(), credentials.1.as_deref()) {
        ("public", None) => Ok(client),
        ("confidential", Some(secret))
            if crate::rpc::constant_time_eq(
                hash_key(&store.key_secret, secret).as_bytes(),
                store
                    .connection()?
                    .query_row(
                        "SELECT secret_hash FROM hub_oidc_client WHERE client_id=?1",
                        params![client.client_id],
                        |row| row.get::<_, String>(0),
                    )?
                    .as_bytes(),
            ) =>
        {
            Ok(client)
        }
        _ => Err(HubError::unauthenticated("Client authentication failed")),
    }
}

async fn exchange_code(
    state: &Arc<AppState>,
    client: &Client,
    form: &TokenForm,
) -> HubResult<Value> {
    let code = form
        .code
        .as_deref()
        .ok_or_else(|| HubError::invalid_input("code is required"))?;
    let verifier = form
        .code_verifier
        .as_deref()
        .ok_or_else(|| HubError::invalid_input("code_verifier is required"))?;
    if !(43..=128).contains(&verifier.len())
        || !verifier
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
    {
        return Err(HubError::invalid_input("Invalid PKCE verifier"));
    }
    let challenge = URL_SAFE_NO_PAD.encode(sha2::Sha256::digest(verifier.as_bytes()));
    let redirect_uri = form
        .redirect_uri
        .as_deref()
        .ok_or_else(|| HubError::invalid_input("redirect_uri is required"))?;
    // Reading first avoids consuming a code when PKCE or client binding fails.
    // issue_tokens repeats these checks while atomically consuming the code.
    let grant = state
        .store
        .connection()?
        .query_row(
            "SELECT user_id, workbench_id, scopes, nonce FROM hub_oidc_authorization_code WHERE code_hash=?1 AND client_id=?2 AND redirect_uri=?3 AND code_challenge=?4 AND consumed_at IS NULL AND expires_at > ?5",
            params![hash_key(&state.store.key_secret, code), client.client_id, redirect_uri, challenge, now()],
            |row| {
                Ok(CodeGrant {
                    user_id: row.get(0)?,
                    workbench_id: row.get(1)?,
                    scopes: row.get(2)?,
                    nonce: row.get(3)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| {
            HubError::invalid_input("Authorization code, client binding or PKCE is invalid")
        })?;
    issue_tokens(
        state,
        client,
        &grant.user_id,
        &grant.workbench_id,
        &grant.scopes,
        grant.nonce,
        None,
        Some((code, redirect_uri, &challenge)),
    )
}

fn refresh(state: &Arc<AppState>, client: &Client, form: &TokenForm) -> HubResult<Value> {
    let token = form
        .refresh_token
        .as_deref()
        .ok_or_else(|| HubError::invalid_input("refresh_token is required"))?;
    let hash = hash_key(&state.store.key_secret, token);
    let grant = state
        .store
        .connection()?
        .query_row(
            "SELECT id, user_id, workbench_id, scopes, rotated_at, revoked_at, expires_at FROM hub_oidc_refresh_token WHERE token_hash=?1 AND client_id=?2",
            params![hash, client.client_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, String>(6)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| HubError::invalid_input("Refresh token is invalid"))?;
    if grant.4.is_some() || grant.5.is_some() {
        let mut connection = state.store.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        // A rotated or revoked token may be replayed after its natural expiry;
        // look it up without an expiry predicate and revoke the complete grant.
        revoke_grant_tokens(&transaction, &grant.1, &client.client_id, Some(&grant.2))?;
        transaction.commit()?;
        return Err(HubError::invalid_input(
            "Refresh token was reused or revoked; the application grant was revoked",
        ));
    }
    if grant.6 <= now() {
        return Err(HubError::invalid_input("Refresh token has expired"));
    }
    issue_tokens(
        state,
        client,
        &grant.1,
        &grant.2,
        &grant.3,
        None,
        Some(&grant.0),
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn issue_tokens(
    state: &Arc<AppState>,
    client: &Client,
    user_id: &str,
    workbench_id: &str,
    scopes: &str,
    nonce: Option<String>,
    parent_id: Option<&str>,
    code: Option<(&str, &str, &str)>,
) -> HubResult<Value> {
    let access = random_secret("hub_at_");
    let refresh = random_secret("hub_rt_");
    let user = state.store.user(user_id)?;
    let role = state.store.user_workbench_role(user_id, workbench_id)?;
    let mut workbench = state.store.get_workbench(workbench_id)?;
    workbench.role = role;
    let signing = state.store.oidc_signing_key()?;
    PrivateKey::from_pkcs8_pem(&signing.private_pem).map_err(HubError::internal_error)?;
    let now_seconds = time::OffsetDateTime::now_utc().unix_timestamp();
    let mut header = Header::new(Algorithm::RS256);
    header.typ = Some("JWT".into());
    header.kid = Some(signing.id);
    let claims = IdClaims {
        iss: state.config.public_url.clone(),
        sub: user.id,
        aud: client.client_id.clone(),
        exp: now_seconds + ACCESS_TOKEN_LIFETIME.as_secs() as i64,
        iat: now_seconds,
        nonce,
        email: scopes
            .split_ascii_whitespace()
            .any(|scope| scope == "email")
            .then_some(user.email),
        email_verified: scopes
            .split_ascii_whitespace()
            .any(|scope| scope == "email")
            .then_some(false),
        workbench: json!({"id": workbench.id, "slug": workbench.slug, "displayName": workbench.display_name, "role": workbench.role}),
        at_hash: URL_SAFE_NO_PAD.encode(&sha2::Sha256::digest(access.as_bytes())[..16]),
    };
    let id_token = encode(
        &header,
        &claims,
        &EncodingKey::from_rsa_pem(signing.private_pem.as_bytes())
            .map_err(HubError::internal_error)?,
    )
    .map_err(HubError::internal_error)?;
    let mut connection = state.store.connection()?;
    let transaction =
        connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    validate_oidc_grant(&transaction, &client.client_id, user_id, workbench_id)?;
    if let Some((code, redirect_uri, challenge)) = code {
        let consumed = transaction.execute(
            "UPDATE hub_oidc_authorization_code SET consumed_at=?5 WHERE code_hash=?1 AND client_id=?2 AND redirect_uri=?3 AND code_challenge=?4 AND user_id=?6 AND workbench_id=?7 AND consumed_at IS NULL AND expires_at > ?5",
            params![hash_key(&state.store.key_secret, code), client.client_id, redirect_uri, challenge, now(), user_id, workbench_id],
        )?;
        if consumed != 1 {
            return Err(HubError::invalid_input(
                "Authorization code is invalid, used or expired",
            ));
        }
    }
    if let Some(parent_id) = parent_id {
        let rotated = transaction.execute(
            "UPDATE hub_oidc_refresh_token SET rotated_at=?2 WHERE id=?1 AND client_id=?3 AND user_id=?4 AND workbench_id=?5 AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > ?2",
            params![parent_id, now(), client.client_id, user_id, workbench_id],
        )?;
        if rotated != 1 {
            // Token rotation and replacement are one transaction. A concurrent
            // replay wins no replacement and revokes every token in the grant.
            revoke_grant_tokens(&transaction, user_id, &client.client_id, Some(workbench_id))?;
            transaction.commit()?;
            return Err(HubError::invalid_input(
                "Refresh token was reused; the application grant was revoked",
            ));
        }
    }
    transaction.execute(
        "INSERT INTO hub_oidc_access_token(id, token_hash, client_id, user_id, workbench_id, scopes, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![new_id("at"), hash_key(&state.store.key_secret, &access), client.client_id, user_id, workbench_id, scopes, expiry(time::Duration::seconds(ACCESS_TOKEN_LIFETIME.as_secs() as i64))?, now()],
    )?;
    transaction.execute(
        "INSERT INTO hub_oidc_refresh_token(id, token_hash, parent_id, client_id, user_id, workbench_id, scopes, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![new_id("rt"), hash_key(&state.store.key_secret, &refresh), parent_id, client.client_id, user_id, workbench_id, scopes, expiry(time::Duration::seconds(REFRESH_TOKEN_LIFETIME.as_secs() as i64))?, now()],
    )?;
    transaction.commit()?;
    Ok(
        json!({"access_token": access, "token_type": "Bearer", "expires_in": ACCESS_TOKEN_LIFETIME.as_secs(), "refresh_token": refresh, "id_token": id_token, "scope": scopes}),
    )
}

fn validate_oidc_grant(
    connection: &rusqlite::Connection,
    client_id: &str,
    user_id: &str,
    workbench_id: &str,
) -> HubResult<()> {
    connection
        .query_row(
            "SELECT 1 FROM hub_oidc_consent o JOIN hub_oidc_client c ON c.client_id=o.client_id AND c.status='active' JOIN hub_user u ON u.id=o.user_id AND u.status='active' JOIN hub_workbench w ON w.id=o.workbench_id AND w.status='active' JOIN hub_workbench_member m ON m.workbench_id=o.workbench_id AND m.user_id=o.user_id WHERE o.client_id=?1 AND o.user_id=?2 AND o.workbench_id=?3 AND o.revoked_at IS NULL",
            params![client_id, user_id, workbench_id],
            |_| Ok(()),
        )
        .optional()?
        .ok_or_else(|| {
            HubError::permission_denied(
                "The user, application consent or workbench grant is no longer active",
            )
        })?;
    Ok(())
}

async fn userinfo(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let result = (|| {
        let token = crate::sync::bearer(&headers)?;
        Ok(token_response(state.store.oidc_userinfo(token)?))
    })();
    result.unwrap_or_else(|error: HubError| {
        oauth_error("invalid_token", &error.to_string(), error.status_code())
    })
}

async fn revoke(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(form): Form<RevokeForm>,
) -> Response {
    let result = (|| {
        let credentials = client_credentials(
            &headers,
            form.client_id.as_deref(),
            form.client_secret.as_deref(),
        )?;
        let client = authenticate_client(&state.store, &credentials)?;
        let hash = hash_key(&state.store.key_secret, &form.token);
        let mut connection = state.store.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "UPDATE hub_oidc_access_token SET revoked_at=?2 WHERE token_hash=?1 AND client_id=?3",
            params![hash, now(), &client.client_id],
        )?;
        transaction.execute(
            "UPDATE hub_oidc_refresh_token SET revoked_at=?2 WHERE token_hash=?1 AND client_id=?3",
            params![hash, now(), &client.client_id],
        )?;
        transaction.commit()?;
        Ok(StatusCode::OK.into_response())
    })();
    result.unwrap_or_else(|error: HubError| {
        oauth_error(
            "invalid_client",
            &error.to_string(),
            StatusCode::UNAUTHORIZED,
        )
    })
}

fn token_response(value: Value) -> Response {
    (
        [
            (CACHE_CONTROL, "no-store"),
            (axum::http::header::PRAGMA, "no-cache"),
        ],
        Json(value),
    )
        .into_response()
}

fn oauth_error(code: &str, description: &str, status: StatusCode) -> Response {
    (
        status,
        [
            (CACHE_CONTROL, "no-store"),
            (axum::http::header::PRAGMA, "no-cache"),
        ],
        Json(json!({"error": code, "error_description": description})),
    )
        .into_response()
}

fn require_same_origin(state: &AppState, headers: &HeaderMap) -> HubResult<()> {
    let origin = headers
        .get(axum::http::header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
            HubError::permission_denied("Origin is required for authorization approval")
        })?;
    if origin.trim_end_matches('/') != state.config.public_url {
        return Err(HubError::permission_denied(
            "Cross-origin approval is not allowed",
        ));
    }
    Ok(())
}
