use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    body::Body,
    extract::{Path, Request, State},
    http::{HeaderMap, Method, StatusCode, header::AUTHORIZATION},
    response::Response,
};
use reqwest::Url;
use turso::Builder;

use crate::{
    error::{HubError, HubResult},
    store::{Principal, Store},
};

#[derive(Clone)]
pub struct SyncService {
    store: Store,
    upstream: Option<Url>,
    data_dir: PathBuf,
    http: reqwest::Client,
    events: tokio::sync::broadcast::Sender<crate::store::Event>,
    databases: Arc<Mutex<HashMap<String, Arc<turso::Database>>>>,
}

impl SyncService {
    pub fn new(
        store: Store,
        upstream: Option<Url>,
        data_dir: PathBuf,
        events: tokio::sync::broadcast::Sender<crate::store::Event>,
    ) -> Self {
        Self {
            store,
            upstream,
            data_dir,
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(65))
                .build()
                .expect("valid HTTP client"),
            databases: Arc::new(Mutex::new(HashMap::new())),
            events,
        }
    }

    pub fn enabled(&self) -> bool {
        self.upstream.is_some()
    }

    pub async fn provision(
        &self,
        principal: &Principal,
        workbench_id: &str,
        resource: &str,
        schema_version: i64,
    ) -> HubResult<crate::store::Resource> {
        let row = self
            .store
            .create_resource(principal, workbench_id, resource, schema_version)?;
        if !self.enabled() {
            return Err(HubError::new(
                "turso_not_configured",
                "The resource was registered, but sync is unavailable until HUB_TURSO_UPSTREAM is configured.",
                true,
            ));
        }
        self.initialize_local(&row).await?;
        self.initialize_upstream(&row).await?;
        self.store
            .mark_resource_ready_and_publish(&row.id, &self.events)
    }

    async fn initialize_upstream(&self, resource: &crate::store::Resource) -> HubResult<()> {
        let upstream = self.upstream.as_ref().expect("checked by provision");
        let url = upstream
            .join(&format!("db/{}/v2/pipeline", resource.internal_name))
            .map_err(HubError::internal_error)?;
        let body = serde_json::json!({"requests":[{"type":"execute","stmt":{"sql":"SELECT 1","args":[],"want_rows":true}}]});
        let response = self
            .http
            .post(url)
            .header("content-type", "application/json")
            .body(serde_json::to_vec(&body).map_err(HubError::internal_error)?)
            .send()
            .await
            .map_err(|error| {
                HubError::new(
                    "resource_not_ready",
                    format!("Turso upstream cannot provision the database: {error}"),
                    true,
                )
            })?;
        if !response.status().is_success() {
            return Err(HubError::new(
                "resource_not_ready",
                format!(
                    "Turso upstream returned HTTP {} while provisioning",
                    response.status()
                ),
                true,
            ));
        }
        Ok(())
    }

    async fn initialize_local(&self, resource: &crate::store::Resource) -> HubResult<()> {
        {
            let databases = self
                .databases
                .lock()
                .map_err(|_| HubError::internal("Database registry is unavailable"))?;
            if databases.contains_key(&resource.internal_name) {
                return Ok(());
            }
        }
        let path = self
            .data_dir
            .join("validation")
            .join(format!("{}.db", resource.id));
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let db = Builder::new_local(path.to_string_lossy().as_ref())
            .build()
            .await
            .map_err(|error| {
                HubError::new(
                    "resource_not_ready",
                    format!("Cannot open local Turso database: {error}"),
                    true,
                )
            })?;
        self.databases
            .lock()
            .map_err(|_| HubError::internal("Database registry is unavailable"))?
            .insert(resource.internal_name.clone(), Arc::new(db));
        Ok(())
    }

    pub async fn proxy(&self, request: Request, operation: &str) -> HubResult<Response> {
        if request.method() != Method::POST {
            return Err(HubError::invalid_input(
                "Turso sync endpoints accept POST only",
            ));
        }
        let upstream = self.upstream.as_ref().ok_or_else(|| {
            HubError::new(
                "turso_not_configured",
                "Turso sync is not configured on this Hub",
                true,
            )
        })?;
        let logical_stem = request
            .extensions()
            .get::<Path<String>>()
            .map(|path| path.0.clone())
            .ok_or_else(|| HubError::not_found("Database not found"))?;
        let presented = bearer(request.headers())?;
        let principal = if presented.starts_with("hub_at_") {
            self.store.authenticate_oidc_access(presented)?
        } else {
            self.store.authenticate(presented)?
        };
        let resource = self
            .store
            .resource_by_internal_name(&principal, &logical_stem)?;
        let url = upstream
            .join(&format!("db/{}/{operation}", resource.internal_name))
            .map_err(HubError::internal_error)?;
        let content_type = request
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .cloned();
        let body = axum::body::to_bytes(request.into_body(), 16 * 1024 * 1024)
            .await
            .map_err(|_| HubError::invalid_input("Invalid or oversized sync request"))?;
        let mut outgoing = self.http.post(url).body(body).header(
            reqwest::header::HOST,
            upstream.host_str().unwrap_or("localhost"),
        );
        if let Some(content_type) = content_type {
            outgoing = outgoing.header(reqwest::header::CONTENT_TYPE, content_type);
        }
        let response = outgoing.send().await.map_err(|error| {
            HubError::new(
                "sync_protocol_error",
                format!("Turso sync is unavailable: {error}"),
                true,
            )
        })?;
        let status =
            StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .cloned();
        let mut builder = Response::builder().status(status);
        if let Some(content_type) = content_type {
            builder = builder.header(reqwest::header::CONTENT_TYPE, content_type);
        }
        builder
            .body(Body::from_stream(response.bytes_stream()))
            .map_err(HubError::internal_error)
    }
}

pub async fn pipeline(
    State(state): State<Arc<crate::server::AppState>>,
    request: Request,
) -> Response {
    match state.sync.proxy(request, "v2/pipeline").await {
        Ok(response) => response,
        Err(error) => error.into_response(),
    }
}

pub async fn pull(State(state): State<Arc<crate::server::AppState>>, request: Request) -> Response {
    match state.sync.proxy(request, "pull-updates").await {
        Ok(response) => response,
        Err(error) => error.into_response(),
    }
}

use axum::response::IntoResponse;

pub fn bearer(headers: &HeaderMap) -> HubResult<&str> {
    headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .or_else(|| {
            headers
                .get("x-api-key")
                .and_then(|value| value.to_str().ok())
        })
        .ok_or_else(|| {
            HubError::unauthenticated(
                "Provide Authorization: Bearer <workbench-api-key> or X-API-Key",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_sync_is_explicit() {
        let store = Store::open_for_test();
        let service = SyncService::new(
            store,
            None,
            PathBuf::from(":memory:"),
            tokio::sync::broadcast::channel(8).0,
        );
        assert!(!service.enabled());
    }
}
