//! The models of TwoRouter, called directly: no key and no HTTP. Its report shows the plugin and the user.
use crate::Cx;
use agent_core::{Model, ModelError, ModelInfo, ModelRequest, ModelStream, OpenAi, Problem, Replies};
use async_trait::async_trait;
use futures_util::{StreamExt, stream};
use std::time::Duration;
use twodb_sdk::{CallError, Error, Plugin, Requires};

/// Some models think for minutes without a word.
const SILENCE: Duration = Duration::from_secs(300);

pub struct Router<P: Plugin> {
    pub cx: Cx<P>,
    pub info: Option<ModelInfo>,
}
/// What is known about a model as `Settings::model` names it: `<connection>/<model>`, the name of a connection, or only the model.
pub async fn info<P: Plugin + Requires<tworouter_api::Contract>>(cx: &Cx<P>, model: &str) -> Option<ModelInfo> {
    let all = cx.call(tworouter_api::AllModels).await.ok()?;
    let found = all.iter().find(|m| m.id == model).or_else(|| all.iter().find(|m| m.model.id == model))?;
    let m = &found.model;
    Some(ModelInfo { context: m.context, max_output: m.max_output, sees_images: m.input.iter().any(|i| i == "image"), thinks: m.thinks })
}

#[async_trait]
impl<P: Plugin + Requires<tworouter_api::Contract>> Model for Router<P> {
    async fn stream(&self, r: ModelRequest) -> Result<ModelStream, ModelError> {
        let body = OpenAi::plain_body(&r, self.info.as_ref().is_none_or(|i| i.sees_images));
        let pieces = self.cx.stream(tworouter_api::Chat { body });
        let state = (Some((pieces, Replies::default())), vec![].into_iter());
        Ok(stream::unfold(state, |(mut open, mut ready): (_, std::vec::IntoIter<_>)| async move {
            loop {
                if let Some(e) = ready.next() {
                    return Some((Ok(e), (open, ready)));
                }
                let (mut pieces, mut replies): (twodb_sdk::Pieces<tworouter_api::Chat>, Replies) = open.take()?;
                let events = match tokio::time::timeout(SILENCE, pieces.next()).await {
                    Err(_) => Err(ModelError::new(Problem::Network, "The provider sent nothing for too long.")),
                    Ok(None) => replies.end(),
                    Ok(Some(Err(e))) => Err(refused(e)),
                    Ok(Some(Ok(v))) => {
                        let events = replies.piece(&v);
                        open = Some((pieces, replies));
                        events
                    }
                };
                match events {
                    Ok(e) => ready = e.into_iter(),
                    Err(e) => return Some((Err(e), (None, vec![].into_iter()))),
                }
            }
        })
        .boxed())
    }
    async fn info(&self, _: &str) -> Option<ModelInfo> {
        self.info.clone()
    }
}
fn refused(e: CallError<Error>) -> ModelError {
    let e: Error = e.into();
    match e.code.strip_prefix("tworouter.") {
        Some(code) => Replies::error(code, &e.message),
        None => ModelError::new(Problem::Server, e.message),
    }
}

/// For a chat whose settings cannot be read: the user gets the reason as the end of the turn.
pub struct Broken(pub String);
#[async_trait]
impl Model for Broken {
    async fn stream(&self, _: ModelRequest) -> Result<ModelStream, ModelError> {
        Err(ModelError::new(Problem::Request, self.0.clone()))
    }
    async fn info(&self, _: &str) -> Option<ModelInfo> {
        None
    }
}
