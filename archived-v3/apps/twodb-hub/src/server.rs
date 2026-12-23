use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    body::Body,
    extract::{
        DefaultBodyLimit, Query, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{
        HeaderMap, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    },
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use rust_embed::RustEmbed;
use serde::Deserialize;
use tokio::{net::TcpListener, sync::broadcast};
use tower_http::{
    catch_panic::CatchPanicLayer,
    compression::CompressionLayer,
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    trace::TraceLayer,
};

use crate::{
    config::Config,
    error::{HubError, HubResult},
    rpc,
    store::{Principal, Store},
    sync::{self, SyncService},
};

#[derive(RustEmbed)]
#[folder = "web/dist/"]
struct WebAssets;

pub struct AppState {
    pub config: Config,
    pub store: Store,
    pub sync: Arc<SyncService>,
    pub events: broadcast::Sender<crate::store::Event>,
}

impl AppState {
    pub fn publish(&self, event: crate::store::Event) {
        let _ = self.events.send(event);
    }
}

pub async fn serve(config: Config) -> HubResult<()> {
    std::fs::create_dir_all(&config.data_dir)?;
    let store = Store::open(&config.control_database_path(), config.key_secret.clone())?;
    store.set_development_user_email(&config.admin_email)?;
    let (events, _) = broadcast::channel(2048);
    let sync = Arc::new(SyncService::new(
        store.clone(),
        config
            .turso_upstream
            .as_ref()
            .map(|value| reqwest::Url::parse(value))
            .transpose()
            .map_err(HubError::internal_error)?,
        config.application_database_path(),
        events.clone(),
    ));
    let state = Arc::new(AppState {
        config,
        store,
        sync,
        events,
    });
    let listener = TcpListener::bind(&state.config.bind).await?;
    tracing::info!(address = %state.config.bind, web = %state.config.public_url, turso_sync = state.sync.enabled(), "TwoDB Hub listening");
    axum::serve(listener, app(state))
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}

async fn shutdown() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("TwoDB Hub shutting down");
}

pub fn app(state: Arc<AppState>) -> Router {
    Router::new()
        .route(
            "/api/health/live",
            get(|| async { Json(serde_json::json!({"status": "ok"})) }),
        )
        .route("/api/health/ready", get(ready))
        .route("/api/rpc/v1", post(rpc::dispatch))
        .route("/api/ws/v1", get(websocket))
        .route("/api/oidc/authorize/approve", post(crate::oidc::approve))
        .route(
            "/api/v1/sync/databases/{name}/v2/pipeline",
            post(sync::pipeline),
        )
        .route(
            "/api/v1/sync/databases/{name}/pull-updates",
            post(sync::pull),
        )
        .merge(crate::oidc::routes())
        .route("/api", any(api_not_found))
        .route("/api/", any(api_not_found))
        .route("/api/{*path}", any(api_not_found))
        .fallback(get(asset))
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(middleware::from_fn(security_headers))
        .layer(CatchPanicLayer::new())
        .layer(CompressionLayer::new())
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(TraceLayer::new_for_http())
        .layer(SetRequestIdLayer::new(
            axum::http::header::HeaderName::from_static("x-request-id"),
            MakeRequestUuid,
        ))
        .with_state(state)
}

async fn ready(State(state): State<Arc<AppState>>) -> HubResult<Json<serde_json::Value>> {
    state.store.health_check()?;
    Ok(Json(
        serde_json::json!({"status": "ready", "tursoSync": state.sync.enabled()}),
    ))
}

async fn api_not_found() -> Response {
    HubError::not_found("API route not found").into_response()
}

async fn websocket(
    State(state): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let principal = match query.get("ticket").filter(|value| value.starts_with("ws_")) {
        Some(ticket) => match state.store.consume_ws_ticket(ticket) {
            Ok(principal) => principal,
            Err(error) => return error.into_response(),
        },
        None => match sync::bearer(&headers).and_then(|key| state.store.authenticate(key)) {
            Ok(principal) => principal,
            Err(error) => return error.into_response(),
        },
    };
    upgrade
        .max_message_size(64 * 1024)
        .max_frame_size(64 * 1024)
        .on_upgrade(move |socket| websocket_session(state, principal, socket))
}

#[derive(Deserialize)]
#[serde(
    rename_all = "camelCase",
    tag = "type",
    rename_all_fields = "camelCase"
)]
enum ClientFrame {
    Subscribe {
        workbench_id: String,
        #[serde(default)]
        last_cursor: i64,
    },
    Unsubscribe,
    Pong {
        #[allow(dead_code)]
        nonce: Option<String>,
    },
}

async fn websocket_session(state: Arc<AppState>, principal: Principal, mut socket: WebSocket) {
    let mut receiver = state.events.subscribe();
    let hello = serde_json::json!({"type": "hello", "protocol": 1, "workbenchIds": [principal.workbench_id]});
    if socket
        .send(Message::Text(hello.to_string().into()))
        .await
        .is_err()
    {
        return;
    }
    let mut subscribed = false;
    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        let frame = match serde_json::from_str::<ClientFrame>(&text) { Ok(frame) => frame, Err(_) => {
                            let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":"invalid_input","message":"Invalid event frame"}).to_string().into())).await;
                            continue;
                        }};
                        match frame {
                            ClientFrame::Subscribe { workbench_id, last_cursor } => {
                                if let Err(error) = state.store.authorize_workbench(&principal, &workbench_id) {
                                    let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":error.code(),"message":"Workbench subscription denied"}).to_string().into())).await;
                                    continue;
                                }
                                subscribed = true;
                                match state.store.events_after(&principal, &workbench_id, last_cursor, 500) {
                                    Ok(events) => for event in events {
                                        if socket.send(Message::Text(event_json(&event).to_string().into())).await.is_err() { return; }
                                    },
                                    Err(_) => { let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":"internal_error","message":"Cannot replay events"}).to_string().into())).await; }
                                }
                                let _ = socket.send(Message::Text(serde_json::json!({"type":"replay.complete","workbenchId":workbench_id}).to_string().into())).await;
                            }
                            ClientFrame::Unsubscribe => subscribed = false,
                            ClientFrame::Pong { .. } => {}
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {},
                    Some(Err(_)) => break,
                }
            }
            event = receiver.recv(), if subscribed => {
                if state.store.authorize_workbench(&principal, &principal.workbench_id).is_err() {
                    let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":"unauthenticated","message":"The credential or workbench grant is no longer active"}).to_string().into())).await;
                    break;
                }
                match event {
                    Ok(event) if event.workbench_id == principal.workbench_id => {
                        if socket.send(Message::Text(event_json(&event).to_string().into())).await.is_err() { break; }
                    }
                    Ok(_) => {},
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":"slow_consumer","message":"Reconnect with the last acknowledged cursor"}).to_string().into())).await;
                        break;
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            _ = tokio::time::sleep(Duration::from_secs(30)) => {
                if subscribed && state.store.authorize_workbench(&principal, &principal.workbench_id).is_err() {
                    let _ = socket.send(Message::Text(serde_json::json!({"type":"error","code":"unauthenticated","message":"The credential or workbench grant is no longer active"}).to_string().into())).await;
                    break;
                }
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
        }
    }
}

fn event_json(event: &crate::store::Event) -> serde_json::Value {
    serde_json::json!({"type":"event","cursor":event.cursor,"workbenchId":event.workbench_id,"kind":event.kind,"resourceId":event.resource_id,"payload":event.payload,"createdAt":event.created_at})
}

async fn asset(uri: axum::http::Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return api_not_found().await;
    }
    if path.split('/').any(|part| part == "..") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let requested = if path.is_empty() { "index.html" } else { path };
    let (name, embedded) = match WebAssets::get(requested) {
        Some(file) => (requested, Some(file)),
        None => ("index.html", WebAssets::get("index.html")),
    };
    if let Some(file) = embedded {
        let mime = if name.ends_with(".html") {
            "text/html; charset=utf-8".to_owned()
        } else {
            mime_guess::from_path(name)
                .first_or_octet_stream()
                .to_string()
        };
        let immutable = name.starts_with("assets/") && name.contains('-');
        let cache = if immutable {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime)
            .header(CACHE_CONTROL, cache)
            .body(Body::from(file.data.to_vec()))
            .expect("static response");
    }
    (StatusCode::OK, [(CONTENT_TYPE, "text/html; charset=utf-8"), (CACHE_CONTROL, "no-cache")], r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>TwoDB Hub</title></head><body><main><h1>TwoDB Hub</h1><p>The API is running. Build the React UI with <code>pnpm --filter @twodb/hub-web build</code> and rebuild Hub to embed it.</p></main></body></html>"#).into_response()
}

async fn security_headers(request: Request<axum::body::Body>, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        "x-content-type-options",
        "nosniff".parse().expect("static header"),
    );
    headers.insert(
        "referrer-policy",
        "no-referrer".parse().expect("static header"),
    );
    headers.insert("x-frame-options", "DENY".parse().expect("static header"));
    response
}
