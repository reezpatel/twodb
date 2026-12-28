//! Finds the account for a model, and talks to it.
use crate::{TwoRouter, accounts::{self, with}, tables::{ConnectionRow, ModelRow}, told, usage::Record};
use futures_util::StreamExt;
use serde_json::Value;
use twodb_sdk::prelude::*;
use tworouter_api::{Chat, Complete, ConnectionState, Transcribe};
use tworouter_core::{ChatEvent, ChatRequest, ChatStream, Fold, Kind, Pieces, RouterError, audio::{Recording, Transcript}};

type Cx = twodb_sdk::prelude::Cx<TwoRouter>;

/// `<connection>/<model>`, a connection with a default model, or the id of a model that one of them has.
pub async fn find(cx: &Cx, asked: &str) -> Result<(ConnectionRow, String), RouterError> {
    let asked = asked.trim();
    let all = accounts::all(cx).await.map_err(inside)?;
    let named = |name: &str| all.iter().find(|c| c.name.eq_ignore_ascii_case(name)).cloned();
    if let Some((c, model)) = asked.split_once('/').and_then(|(c, m)| Some((named(c)?, m)))
        && !model.is_empty()
    {
        return Ok((c, model.into()));
    }
    if let Some(c) = named(asked) {
        let none = || RouterError::new(Kind::ModelNotFound, format!("{} has no default model. Ask for `{}/<model>`.", c.name, c.name));
        let model = c.default_model.clone().ok_or_else(none)?;
        return Ok((c, model));
    }
    let model = asked.to_string();
    let have = cx.db().all(ModelRow::query().filter(ModelRow::MODEL.eq(model.clone()))).await.map_err(inside)?;
    let mut all: Vec<_> = all.into_iter().filter(|c| have.iter().any(|m| m.connection == c.id)).collect();
    // One that works, otherwise the oldest.
    all.sort_by_key(|c| matches!(c.clone().info().state, ConnectionState::NeedsSignIn | ConnectionState::Failed));
    let first = all.into_iter().next().ok_or_else(|| RouterError::new(Kind::ModelNotFound, format!("No connection has the model `{model}`. Ask for `<connection>/<model>`.")))?;
    Ok((first, model))
}
pub fn inside(e: Error) -> RouterError {
    error!(detail = e.detail, "a request failed: {}", e.message);
    RouterError::new(Kind::Provider, e.message)
}

/// A reply that is being written.
pub struct Reply {
    events: ChatStream,
    record: Record,
    pub connection: String,
    /// Options and parts the provider cannot use.
    pub ignored: Vec<String>,
}
impl Reply {
    pub async fn next(&mut self) -> Option<Result<ChatEvent, RouterError>> {
        let e = self.events.next().await;
        match &e {
            None => _ = self.record.result.get_or_insert(Ok(())),
            Some(Err(e)) => self.record.result = Some(Err(e.clone())),
            Some(Ok(ChatEvent::Usage(u))) => self.record.usage = *u,
            Some(Ok(ChatEvent::ToolStart { name, .. })) => self.record.tools.push(name.clone()),
            _ => {}
        }
        e
    }
}

pub async fn start(cx: &Cx, r: &ChatRequest) -> Result<Reply, RouterError> {
    let (row, model) = find(cx, &r.model).await?;
    let subscription = crate::registry().get(&row.provider).is_some_and(|p| p.sign_in.is_some());
    let mut record = Record::start(cx, &row, &model, subscription);
    let own = ChatRequest { model, ..r.clone() };
    let own = &own;
    match with(cx, &row, |ready| async move { ready.live().chat(own).await }).await {
        Ok((events, ignored)) => {
            accounts::note(cx, row.id, None).await.map_err(inside)?;
            Ok(Reply { events, record, connection: row.name, ignored })
        }
        Err(e) => {
            record.result = Some(Err(e.clone()));
            if e.kind == Kind::SignIn {
                accounts::note(cx, row.id, Some(&e)).await.map_err(inside)?;
            }
            Err(e)
        }
    }
}
pub async fn fold(mut reply: Reply, model: &str) -> Result<Value, RouterError> {
    let mut all = Fold::new(model);
    while let Some(e) = reply.next().await {
        all.event(e?);
    }
    Ok(all.end())
}
pub async fn whole(cx: &Cx, body: Value) -> Result<Value, RouterError> {
    let r = ChatRequest::parse(body)?;
    fold(start(cx, &r).await?, &r.model).await
}

pub async fn complete(cx: Cx, r: Complete) -> Result<Value> {
    whole(&cx, r.body).await.map_err(told)
}
pub async fn stream(cx: Cx, r: Chat, mut out: Out<Value>) -> Result<()> {
    let r = ChatRequest::parse(r.body).map_err(told)?;
    let mut reply = start(&cx, &r).await.map_err(told)?;
    let mut pieces = Pieces::new(&r.model, r.wants_usage());
    while let Some(e) = reply.next().await {
        if let Some(p) = pieces.event(e.map_err(told)?) {
            out.send(p).await?;
        }
    }
    for p in pieces.end() {
        out.send(p).await?;
    }
    Ok(())
}

pub async fn speech(cx: &Cx, r: Recording) -> Result<Transcript, RouterError> {
    let (row, model) = find(cx, &r.model).await?;
    let mut record = Record::start(cx, &row, &model, false);
    let own = &Recording { model, ..r };
    let done = with(cx, &row, |ready| async move { ready.live().transcribe(own.clone()).await }).await;
    record.result = Some(done.as_ref().map(|_| ()).map_err(Clone::clone));
    done
}
pub async fn transcribe(cx: Cx, r: Transcribe) -> Result<String> {
    let more = [("language", r.language), ("prompt", r.prompt), ("response_format", Some("json".into()))];
    let more = more.into_iter().filter_map(|(k, v)| Some((k.to_string(), v?))).collect();
    let done = speech(&cx, Recording { name: r.file_name, kind: r.kind, data: r.data.into(), model: r.model, more }).await.map_err(told)?;
    let text = serde_json::from_str::<Value>(&done.body).ok().and_then(|v| v["text"].as_str().map(String::from));
    text.ok_or_else(|| told(RouterError::new(Kind::Provider, "The provider sent no text.")))
}
