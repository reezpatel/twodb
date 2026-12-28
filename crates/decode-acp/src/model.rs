//! The provider, with what the settings know better about its models.
use crate::settings::Settings;
use agent_acp::ModelChoice;
use agent_core::{Model, ModelError, ModelInfo, ModelRequest, ModelStream, OpenAi, Quota};
use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;

const PATIENCE: Duration = Duration::from_secs(8);

pub struct Provider {
    api: OpenAi,
    known: Vec<crate::settings::ModelSettings>,
}
impl Provider {
    pub fn new(s: &Settings) -> Result<Self, String> {
        if s.address.trim().is_empty() {
            return Err("The settings need an `address`: that of TwoRouter or of another provider with the API of OpenAI.".into());
        }
        let api = OpenAi::new(&s.address, &s.key).map_err(|e| e.message)?;
        Ok(Provider { api, known: s.models.clone() })
    }
    /// Those of the provider first.
    pub async fn choices(&self) -> Vec<ModelChoice> {
        // Nobody should wait long for a session because of this.
        let told = tokio::time::timeout(PATIENCE, self.api.models()).await.unwrap_or_default();
        let mut all: Vec<_> = told.into_iter().map(|(id, name, i)| ModelChoice { id, name, context: i.context, thinks: i.thinks }).collect();
        for k in &self.known {
            let name = k.name.clone();
            match all.iter_mut().find(|m| m.id == k.id) {
                Some(m) => {
                    m.name = name.unwrap_or(std::mem::take(&mut m.name));
                    m.context = k.context.or(m.context);
                }
                None => all.push(ModelChoice { id: k.id.clone(), name: name.unwrap_or_else(|| k.id.clone()), context: k.context, thinks: false }),
            }
        }
        all
    }
    pub async fn ids(&self) -> Vec<String> {
        self.choices().await.into_iter().map(|m| m.id).collect()
    }
    /// What is left on the account of this model, if the provider is TwoRouter.
    pub async fn quota(&self, model: &str) -> Result<Option<Quota>, ModelError> {
        self.api.quota(model).await
    }
    /// What is sent for this request.
    pub fn body(&self, r: &ModelRequest) -> Value {
        self.api.body(r)
    }
}
#[async_trait]
impl Model for Provider {
    async fn stream(&self, r: ModelRequest) -> Result<ModelStream, ModelError> {
        self.api.stream(r).await
    }
    async fn info(&self, model: &str) -> Option<ModelInfo> {
        let told = self.api.info(model).await;
        let Some(k) = self.known.iter().find(|k| k.id == model) else { return told };
        let told = told.unwrap_or_default();
        Some(ModelInfo { context: k.context.or(told.context), max_output: k.max_output.or(told.max_output), ..told })
    }
}
