use std::sync::Arc;

use axum::{
    Json,
    extract::State,
    http::{
        HeaderMap,
        header::{HeaderValue, SET_COOKIE},
    },
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    error::{ErrorBody, HubError, HubResult},
    server::AppState,
    store::{NewWorkbench, Quotas},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcRequest {
    pub id: Option<String>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
    #[allow(dead_code)]
    pub idempotency_key: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcResponse {
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ErrorBody>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Login {
    email: String,
    password: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkbenchId {
    workbench_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateResource {
    workbench_id: String,
    resource: String,
    #[serde(default = "default_schema_version")]
    schema_version: i64,
}
fn default_schema_version() -> i64 {
    1
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResourceSelector {
    id: String,
    workbench_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateWorkbench {
    display_name: Option<String>,
    database_count_limit: Option<i64>,
    database_bytes_limit: Option<i64>,
    physical_database_bytes_limit: Option<i64>,
    storage_bytes_limit: Option<i64>,
    max_object_bytes: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateWorkbench {
    workbench_id: String,
    display_name: Option<String>,
    database_count_limit: Option<i64>,
    database_bytes_limit: Option<i64>,
    physical_database_bytes_limit: Option<i64>,
    storage_bytes_limit: Option<i64>,
    max_object_bytes: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RotateKey {
    workbench_id: String,
    key_id: Option<String>,
    name: Option<String>,
    overlap_seconds: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeyName {
    workbench_id: String,
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeySelector {
    workbench_id: String,
    key_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateOidcClient {
    name: String,
    redirect_uris: Vec<String>,
    logo_uri: Option<String>,
    #[serde(default)]
    public: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OidcClientSelector {
    client_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OidcGrantSelector {
    client_id: String,
    workbench_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Events {
    workbench_id: String,
    #[serde(default)]
    after: i64,
    #[serde(default = "default_limit")]
    limit: i64,
}
fn default_limit() -> i64 {
    100
}

pub async fn dispatch(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(request): Json<RpcRequest>,
) -> Response {
    let id = request.id.clone();
    let method = request.method.clone();
    let previous_session = browser_session(&headers);
    if !matches!(request.method.as_str(), "system.status" | "auth.login")
        && let Err(error) = require_cookie_origin(&state, &headers, &request.method)
    {
        return error.into_response();
    }
    match handle(&state, &headers, request).await {
        Ok(result) => {
            let mut response = Json(RpcResponse {
                id,
                result: Some(result),
                error: None,
            })
            .into_response();
            if method == "auth.login" {
                match state.store.create_user_session("local-super-admin") {
                    Ok(token) => {
                        let secure = state.config.public_url.starts_with("https://");
                        let cookie = format!(
                            "hub_session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200{}",
                            if secure { "; Secure" } else { "" }
                        );
                        if let Ok(cookie) = HeaderValue::from_str(&cookie) {
                            response.headers_mut().insert(SET_COOKIE, cookie);
                            let csrf = existing_csrf(&headers)
                                .unwrap_or_else(|| crate::identity::random_secret("hub_csrf_"));
                            let cookie = format!(
                                "hub_csrf={csrf}; SameSite=Lax; Path=/; Max-Age=43200{}",
                                if secure { "; Secure" } else { "" }
                            );
                            if let Ok(cookie) = HeaderValue::from_str(&cookie) {
                                response.headers_mut().append(SET_COOKIE, cookie);
                            }
                        }
                    }
                    Err(error) => return error.into_response(),
                }
            } else if method == "auth.logout" {
                if let Some(token) = previous_session {
                    let _ = state.store.revoke_session(token);
                }
                response.headers_mut().append(
                    SET_COOKIE,
                    HeaderValue::from_str(&format!(
                        "hub_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{}",
                        if state.config.public_url.starts_with("https://") {
                            "; Secure"
                        } else {
                            ""
                        }
                    ))
                    .expect("static logout cookie"),
                );
                response.headers_mut().append(
                    SET_COOKIE,
                    HeaderValue::from_str(&format!(
                        "hub_csrf=; SameSite=Lax; Path=/; Max-Age=0{}",
                        if state.config.public_url.starts_with("https://") {
                            "; Secure"
                        } else {
                            ""
                        }
                    ))
                    .expect("static logout cookie"),
                );
            }
            response
        }
        Err(error) => {
            let body = error.body();
            let status = error.status_code();
            (
                status,
                Json(RpcResponse {
                    id,
                    result: None,
                    error: Some(body),
                }),
            )
                .into_response()
        }
    }
}

async fn handle(
    state: &Arc<AppState>,
    headers: &HeaderMap,
    request: RpcRequest,
) -> HubResult<Value> {
    match request.method.as_str() {
        "system.status" => Ok(json!({
            "name": "TwoDB Hub",
            "version": env!("CARGO_PKG_VERSION"),
            "authentication": "development-bootstrap",
            "passkeysEnabled": false,
            "tursoSyncEnabled": state.sync.enabled(),
            "oidcEnabled": true,
            "oidcIssuer": state.config.public_url,
            "publicUrl": state.config.public_url,
        })),
        "auth.login" => {
            let input: Login = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("email and password are required"))?;
            if input
                .email
                .trim()
                .eq_ignore_ascii_case(&state.config.admin_email)
                && constant_time_eq(
                    input.password.as_bytes(),
                    state.config.admin_password.as_bytes(),
                )
            {
                let user = state.store.user("local-super-admin")?;
                Ok(
                    json!({"user": user, "authentication": "development-bootstrap", "emailVerified": false}),
                )
            } else {
                Err(HubError::unauthenticated("Invalid email or password"))
            }
        }
        "auth.session.get" => {
            require_browser_session(headers, &state.store)?;
            session_json(headers, state)
        }
        "auth.logout" => Ok(json!({"signedOut": true, "clearCookie": true})),
        "workbenches.list" => {
            let user = require_browser_user(headers, &state.store)?;
            Ok(json!(state.store.list_workbenches(&user.id)?))
        }
        "workbenches.create" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: CreateWorkbench = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("Invalid workbench input"))?;
            let created = state.store.create_workbench(
                &state.events,
                NewWorkbench {
                    display_name: input.display_name,
                    owner_user_id: Some(user.id.clone()),
                    owner_is_superadmin: user.is_superadmin,
                    database_count_limit: input.database_count_limit,
                    database_bytes_limit: input.database_bytes_limit,
                    physical_database_bytes_limit: input.physical_database_bytes_limit,
                    storage_bytes_limit: input.storage_bytes_limit,
                    max_object_bytes: input.max_object_bytes,
                },
            )?;
            Ok(json!(created))
        }
        "workbenches.get" => {
            let input: WorkbenchId = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            Ok(json!(
                state
                    .store
                    .authorize_workbench(&principal, &input.workbench_id)?
            ))
        }
        "workbenches.update" | "workbenches.quotas.set" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: UpdateWorkbench = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("Invalid workbench update"))?;
            let updated = state.store.update_workbench(
                &state.events,
                &input.workbench_id,
                &user.id,
                input.display_name,
                Quotas {
                    database_count_limit: input.database_count_limit,
                    database_bytes_limit: input.database_bytes_limit,
                    physical_database_bytes_limit: input.physical_database_bytes_limit,
                    storage_bytes_limit: input.storage_bytes_limit,
                    max_object_bytes: input.max_object_bytes,
                },
            )?;
            Ok(json!(updated))
        }
        "workbenches.key.rotate" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: RotateKey = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let rotated = state.store.rotate_key(
                &state.events,
                &user.id,
                &input.workbench_id,
                input.key_id.as_deref(),
                input.name.as_deref(),
                input
                    .overlap_seconds
                    .unwrap_or(state.config.default_key_overlap_seconds),
            )?;
            Ok(json!(rotated))
        }
        "workbenches.keys.list" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: WorkbenchId = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            Ok(json!(
                state.store.list_api_keys(&user.id, &input.workbench_id)?
            ))
        }
        "workbenches.keys.create" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: KeyName = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId and name are required"))?;
            Ok(json!(state.store.create_api_key(
                &state.events,
                &user.id,
                &input.workbench_id,
                &input.name
            )?))
        }
        "workbenches.keys.revoke" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: KeySelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId and keyId are required"))?;
            Ok(json!(state.store.revoke_api_key(
                &state.events,
                &user.id,
                &input.workbench_id,
                &input.key_id
            )?))
        }
        "oidc.clients.list" => {
            let user = require_browser_user(headers, &state.store)?;
            Ok(json!(state.store.list_oidc_clients(&user)?))
        }
        "oidc.clients.get" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: OidcClientSelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("clientId is required"))?;
            Ok(json!(
                state.store.oidc_client_for_user(&user, &input.client_id)?
            ))
        }
        "oidc.clients.create" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: CreateOidcClient = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("name and redirectUris are required"))?;
            Ok(json!(state.store.create_oidc_client(
                &user,
                &input.name,
                input.redirect_uris,
                input.logo_uri,
                input.public
            )?))
        }
        "oidc.clients.secret.rotate" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: OidcClientSelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("clientId is required"))?;
            Ok(json!(
                state.store.rotate_oidc_secret(&user, &input.client_id)?
            ))
        }
        "oidc.clients.delete" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: OidcClientSelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("clientId is required"))?;
            state.store.delete_oidc_client(&user, &input.client_id)?;
            Ok(json!({"deleted": true}))
        }
        "oidc.grants.list" => {
            let user = require_browser_user(headers, &state.store)?;
            Ok(json!(state.store.oidc_consents(&user.id)?))
        }
        "oidc.grants.revoke" => {
            let user = require_browser_user(headers, &state.store)?;
            let input: OidcGrantSelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("clientId and workbenchId are required"))?;
            state
                .store
                .revoke_oidc_grant(&user, &input.client_id, &input.workbench_id)?;
            Ok(json!({"revoked": true}))
        }
        "workbenches.usage.get" => {
            let input: WorkbenchId = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            Ok(json!(state.store.usage(&principal, &input.workbench_id)?))
        }
        "resources.list" => {
            let input: WorkbenchId = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            Ok(json!(
                state
                    .store
                    .list_resources(&principal, &input.workbench_id)?
            ))
        }
        "resources.create" => {
            let input: CreateResource = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId and resource are required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            let resource = state
                .sync
                .provision(
                    &principal,
                    &input.workbench_id,
                    &input.resource,
                    input.schema_version,
                )
                .await?;
            Ok(
                json!({"resource": resource, "connection": {"syncUrl": format!("{}/api/v1/sync/databases/{}", state.config.public_url, resource.internal_name), "protocol": "turso-sync-v1"}}),
            )
        }
        "resources.delete" => {
            let input: ResourceSelector = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("id and workbenchId are required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            let resource = state
                .store
                .delete_resource(&principal, &input.id, &state.events)?;
            Ok(json!({"deleted": true, "resource": resource}))
        }
        "events.ticket.create" => {
            let input: WorkbenchId = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            Ok(
                json!({"ticket": state.store.issue_ws_ticket(&principal, &input.workbench_id)?, "expiresInSeconds": 30}),
            )
        }
        "events.replay" => {
            let input: Events = serde_json::from_value(request.params)
                .map_err(|_| HubError::invalid_input("workbenchId is required"))?;
            let principal = api_key_or_browser(headers, &state.store, &input.workbench_id)?;
            Ok(json!(state.store.events_after(
                &principal,
                &input.workbench_id,
                input.after,
                input.limit
            )?))
        }
        "admin.policy.get" | "admin.users.list" => {
            require_browser_session(headers, &state.store)?;
            Err(HubError::new(
                "not_implemented",
                "Passkey-based user and registration administration is not implemented in this bootstrap slice",
                false,
            ))
        }
        _ => Err(HubError::not_found("Unknown RPC method")),
    }
}

fn session_json(headers: &HeaderMap, state: &AppState) -> HubResult<Value> {
    let user = require_browser_user(headers, &state.store)?;
    Ok(json!({"user": user, "authentication": "development-bootstrap", "emailVerified": false}))
}

pub fn browser_session(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(axum::http::header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|value| {
            value
                .split(';')
                .filter_map(|part| part.trim().strip_prefix("hub_session="))
                .next()
        })
}

pub fn require_browser_user(
    headers: &HeaderMap,
    store: &crate::store::Store,
) -> HubResult<crate::identity::User> {
    let token = browser_session(headers)
        .ok_or_else(|| HubError::unauthenticated("Sign in to manage TwoDB Hub"))?;
    store
        .session_user(token)?
        .ok_or_else(|| HubError::unauthenticated("Your session has expired; sign in again"))
}

pub fn require_browser_session(headers: &HeaderMap, store: &crate::store::Store) -> HubResult<()> {
    require_browser_user(headers, store).map(|_| ())
}

fn api_key_or_browser(
    headers: &HeaderMap,
    store: &crate::store::Store,
    workbench_id: &str,
) -> HubResult<crate::store::Principal> {
    if let Ok(token) = crate::sync::bearer(headers) {
        let principal = if token.starts_with("hub_at_") {
            store.authenticate_oidc_access(token)?
        } else {
            store.authenticate(token)?
        };
        store.authorize_workbench(&principal, workbench_id)?;
        return Ok(principal);
    }
    let token = browser_session(headers)
        .ok_or_else(|| HubError::unauthenticated("Sign in to manage TwoDB Hub"))?;
    let user = require_browser_user(headers, store)?;
    let role = store.user_workbench_role(&user.id, workbench_id)?;
    let _ = role;
    Ok(crate::store::Principal {
        workbench_id: workbench_id.into(),
        generation: 0,
        credential: crate::store::CredentialKind::UserSession,
        token_hash: Some(crate::store::hash_key(&store.key_secret, token)),
        user_id: Some(user.id),
    })
}

pub(crate) fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    use subtle::ConstantTimeEq;
    left.ct_eq(right).into()
}

fn existing_csrf(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .filter_map(|part| part.trim().strip_prefix("hub_csrf="))
        .next()
        .map(str::to_owned)
}

fn require_cookie_origin(state: &AppState, headers: &HeaderMap, method: &str) -> HubResult<()> {
    if crate::sync::bearer(headers).is_ok() {
        return Ok(());
    }
    let origin = headers
        .get(axum::http::header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
            HubError::permission_denied("Origin is required for session-authenticated requests")
        })?;
    if origin.trim_end_matches('/') != state.config.public_url {
        return Err(HubError::permission_denied(
            "Cross-origin request is not allowed",
        ));
    }
    if browser_session(headers).is_none() {
        return Err(HubError::unauthenticated("Sign in to manage TwoDB Hub"));
    }
    if !matches!(
        method,
        "system.status" | "auth.login" | "auth.session.get" | "auth.logout"
    ) {
        let provided = headers
            .get("x-hub-csrf")
            .and_then(|value| value.to_str().ok());
        if provided.is_none()
            || !constant_time_eq(
                provided.unwrap_or_default().as_bytes(),
                existing_csrf(headers).unwrap_or_default().as_bytes(),
            )
        {
            return Err(HubError::permission_denied("Invalid CSRF token"));
        }
    }
    Ok(())
}
