//! What somebody with a link, but without an account, can ask. **Only this**: a guest is not a caller of methods, so no method can
//! be open to them by mistake. They ask at `/api/hooks/layers/<workspace>/..` with the secret of the link in a header, as addresses
//! are written into logs. Every wrong secret counts as many requests, see `webhook` in the server.
use crate::{Cx, Layers, Tx, boards, diagrams, links, look, tables::DiagramRow};
use layers_api::{Diagram, Format, PartInfo, ThemeInfo};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::{LazyLock, Mutex}, time::{Duration, Instant}};
use twodb_sdk::{HttpReply, HttpRequest, http_types::{HeaderValue, Method, StatusCode}, prelude::*};

const SECRET: &str = "x-layers-link";
/// What the page has already. If it is still the same, the reply is empty.
const SEEN: &str = "x-layers-seen";
/// Pictures are the most work, so each link gives only so many in a minute.
const PICTURES: usize = 20;

pub fn register(r: &mut Registrar<Layers>) {
    r.webhook(answer);
}

/// Without names of members, spaces, comments and changes.
#[derive(Serialize)]
struct GuestBoard {
    name: String,
    theme: String,
    themes: Vec<ThemeInfo>,
    diagrams: Vec<GuestDiagram>,
}
#[derive(Serialize)]
struct GuestDiagram {
    id: Id<Diagram>,
    key: String,
    title: String,
    text: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    svg: String,
    parts: Vec<PartInfo>,
}
fn guest(d: DiagramRow) -> Result<GuestDiagram> {
    let d = diagrams::info(d)?;
    Ok(GuestDiagram { id: d.id, key: d.key, title: d.title, text: d.text, x: d.x, y: d.y, width: d.width, height: d.height, svg: d.svg, parts: d.parts })
}

async fn answer(cx: Cx, r: HttpRequest) -> HttpReply {
    match reply(cx, r).await {
        Ok(r) => r,
        Err(e) if e.code == "layers.busy" => HttpReply::new(StatusCode::TOO_MANY_REQUESTS, "text/plain", e.message.into_owned()),
        // Wrong, ended, removed, another board: all the same, so nobody learns which.
        Err(e) if e.code != "internal" => HttpReply::new(StatusCode::NOT_FOUND, "text/plain", ""),
        Err(e) => {
            tracing::error!(detail = ?e.detail, "a guest could not be answered");
            HttpReply::new(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "")
        }
    }
}
async fn reply(cx: Cx, r: HttpRequest) -> Result<HttpReply> {
    let header = |name: &str| r.headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let (secret, seen) = (header(SECRET), header(SEEN));
    // Keys and themes have only letters that need no escaping.
    let field = |name: &str| r.query.split('&').filter_map(|p| p.split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| v.to_string());
    let (key, theme) = (field("key"), field("theme"));
    if r.method != Method::GET || secret.len() != 64 {
        return Err(crate::not_found());
    }
    // The link decides which board it is; nothing else in the request can.
    let ask = async |key: Option<String>| {
        let secret = secret.clone();
        cx.db().unfiltered("a guest with a link").tx(move |tx: &Tx| {
            let link = links::find(tx, &secret)?;
            Ok::<_, Error>((link.id, look::shown(tx, link.board_id, key.as_deref())?))
        }).await
    };
    match &*r.path {
        "/board" => {
            let (_, s) = ask(None).await?;
            let board = GuestBoard { name: s.board.name, theme: s.board.theme, themes: boards::themes(), diagrams: s.all.into_iter().map(guest).collect::<Result<_>>()? };
            let body = serde_json::to_vec(&board).map_err(Error::internal)?;
            let now: String = Sha256::digest(&body).iter().take(16).map(|b| format!("{b:02x}")).collect();
            let mut r = if seen == now { HttpReply::new(StatusCode::NO_CONTENT, "application/json", "") } else { HttpReply::new(StatusCode::OK, "application/json", body) };
            r.headers.insert(SEEN, HeaderValue::from_str(&now).map_err(Error::internal)?);
            Ok(r)
        }
        "/picture" => {
            let (link, s) = ask(key).await?;
            limited(link.to_string())?;
            Ok(HttpReply::new(StatusCode::OK, "image/png", s.png(theme.as_deref(), 4096).await?))
        }
        "/file" => {
            let format = match field("format").as_deref() {
                Some("svg") => Format::Svg,
                Some("json") => Format::Json,
                Some("markdown") => Format::Markdown,
                _ => return Err(crate::not_found()),
            };
            let (_, s) = ask(key).await?;
            let f = s.file(format, theme.as_deref()).await?;
            // Never shown as a page of this address, whatever is in it.
            Ok(HttpReply::new(StatusCode::OK, "application/octet-stream", f.text))
        }
        _ => Err(crate::not_found()),
    }
}
fn limited(link: String) -> Result<()> {
    static LAST: LazyLock<Mutex<HashMap<String, Vec<Instant>>>> = LazyLock::new(Default::default);
    let (mut all, now) = (LAST.lock().unwrap_or_else(|e| e.into_inner()), Instant::now());
    all.retain(|_, t| {
        t.retain(|t| now - *t < Duration::from_secs(60));
        !t.is_empty()
    });
    let mine = all.entry(link).or_default();
    if mine.len() >= PICTURES {
        return Err(Error::new("layers.busy", "Too many pictures at once. Wait a minute."));
    }
    mine.push(now);
    Ok(())
}
