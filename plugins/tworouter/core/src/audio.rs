//! Turning speech into text.
use crate::{Kind, Live, Result, RouterError, error::limited_text, provider::post};
use bytes::Bytes;
use std::time::Duration;
use twodb_http::reqwest::multipart::{Form, Part};

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Recording {
    pub name: String,
    pub kind: String,
    pub data: Bytes,
    pub model: String,
    /// `language`, `prompt`, `response_format`, .. as OpenAI knows them.
    pub more: Vec<(String, String)>,
}
/// As the provider sent it, because the format is up to the caller.
#[derive(Debug, Clone, PartialEq)]
pub struct Transcript {
    pub kind: String,
    pub body: String,
}

impl Live<'_> {
    pub async fn transcribe(&self, r: Recording) -> Result<Transcript> {
        if !self.provider.transcribes {
            return Err(RouterError::new(Kind::Unsupported, format!("{} cannot turn speech into text.", self.provider.label)));
        }
        let kind = if r.kind.is_empty() { "application/octet-stream" } else { &r.kind };
        let file = Part::stream(r.data).file_name(r.name).mime_str(kind).map_err(|_| RouterError::new(Kind::Request, "The type of the file is wrong."))?;
        let form = r.more.into_iter().fold(Form::new().part("file", file).text("model", r.model), |f, (k, v)| f.text(k, v));
        let http = self.signed(post(self.http, &self.account.url("/audio/transcriptions"))?)?;
        let reply = http.multipart(form).timeout(Duration::from_secs(600)).send().await?;
        if !reply.status().is_success() {
            return Err(RouterError::read(reply).await);
        }
        let kind = reply.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/json").into();
        Ok(Transcript { kind, body: limited_text(reply).await? })
    }
}
