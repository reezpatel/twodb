use crate::{
    Kind, Result, RouterError, auth::Auth, catalog, error::limited_text, models::ListModels, quota::ReadQuota, signin::SignIn, wire::Wire,
};
use serde_json::Value;
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use twodb_http::{Http, reqwest::RequestBuilder};

/// One line of the form for a new account.
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub key: &'static str,
    pub label: &'static str,
    pub hint: &'static str,
    pub secret: bool,
    pub required: bool,
}
impl Field {
    pub const fn secret(key: &'static str, label: &'static str) -> Self {
        Field { key, label, hint: "", secret: true, required: true }
    }
    pub const fn plain(key: &'static str, label: &'static str) -> Self {
        Field { key, label, hint: "", secret: false, required: true }
    }
    pub const fn optional(self) -> Self {
        Field { required: false, ..self }
    }
    pub const fn hint(self, hint: &'static str) -> Self {
        Field { hint, ..self }
    }
}

/// A company or server with AI models, put together from parts that can be replaced one by one.
#[derive(Clone)]
pub struct Provider {
    pub id: &'static str,
    pub label: &'static str,
    /// `None`: the user has to enter it.
    pub base_url: Option<&'static str>,
    pub fields: Vec<Field>,
    pub wire: Arc<dyn Wire>,
    pub auth: Arc<dyn Auth>,
    /// Instead of a key.
    pub sign_in: Option<Arc<dyn SignIn>>,
    pub list: Option<Arc<dyn ListModels>>,
    /// The list works without a key, so it does not show that a key is right.
    pub list_is_public: bool,
    /// If the provider gives no list.
    pub models: Vec<&'static str>,
    /// Its name at models.dev, which knows sizes and prices.
    pub models_dev: Option<&'static str>,
    pub quota: Option<Arc<dyn ReadQuota>>,
    pub transcribes: bool,
}

impl Provider {
    /// Any server with the API of OpenAI. Change what differs with the functions below.
    pub fn new(id: &'static str, label: &'static str, base_url: &'static str) -> Self {
        Provider {
            id,
            label,
            base_url: Some(base_url).filter(|u| !u.is_empty()),
            fields: vec![Field::secret("api_key", "API key")],
            wire: Arc::new(crate::wire::OpenAi::default()),
            auth: Arc::new(crate::auth::Bearer),
            sign_in: None,
            list: Some(Arc::new(crate::models::OpenAiList)),
            list_is_public: false,
            models: vec![],
            models_dev: Some(id),
            quota: None,
            transcribes: false,
        }
    }
    pub fn fields(self, fields: impl Into<Vec<Field>>) -> Self {
        Provider { fields: fields.into(), ..self }
    }
    pub fn wire(self, wire: impl Wire + 'static) -> Self {
        Provider { wire: Arc::new(wire), ..self }
    }
    pub fn auth(self, auth: impl Auth + 'static) -> Self {
        Provider { auth: Arc::new(auth), ..self }
    }
    pub fn sign_in(self, sign_in: impl SignIn + 'static) -> Self {
        Provider { sign_in: Some(Arc::new(sign_in)), fields: vec![], ..self }
    }
    pub fn list(self, list: impl ListModels + 'static) -> Self {
        Provider { list: Some(Arc::new(list)), ..self }
    }
    pub fn no_list(self) -> Self {
        Provider { list: None, ..self }
    }
    pub fn public_list(self) -> Self {
        Provider { list_is_public: true, ..self }
    }
    pub fn models(self, models: &[&'static str]) -> Self {
        Provider { models: models.to_vec(), ..self }
    }
    pub fn models_dev(self, id: Option<&'static str>) -> Self {
        Provider { models_dev: id, ..self }
    }
    pub fn quota(self, quota: impl ReadQuota + 'static) -> Self {
        Provider { quota: Some(Arc::new(quota)), ..self }
    }
    pub fn transcribes(self) -> Self {
        Provider { transcribes: true, ..self }
    }
}

/// What is needed to use one account.
#[derive(Clone, Default)]
pub struct Account {
    pub base_url: String,
    /// By the key of the [`Field`].
    pub fields: BTreeMap<String, String>,
    /// From a sign-in.
    pub access_token: Option<String>,
    /// The id of the account at the provider, if it wants one with each request.
    pub account_id: Option<String>,
}
impl Account {
    pub fn field(&self, key: &str) -> Option<&str> {
        self.fields.get(key).map(|v| v.trim()).filter(|v| !v.is_empty())
    }
    pub(crate) fn need(&self, key: &str) -> Result<&str> {
        self.field(key).ok_or_else(|| RouterError::new(Kind::SignIn, "The key of this account is missing. Enter it again."))
    }
    pub(crate) fn token(&self) -> Result<&str> {
        self.access_token.as_deref().ok_or_else(|| RouterError::new(Kind::SignIn, "Sign in to this account again."))
    }
    pub(crate) fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base_url.trim_end_matches('/'))
    }
}

/// An account that is about to be used.
#[derive(Clone, Copy)]
pub struct Live<'a> {
    pub http: &'a Http,
    pub provider: &'a Provider,
    pub account: &'a Account,
}
impl Live<'_> {
    pub(crate) fn signed(&self, r: RequestBuilder) -> Result<RequestBuilder> {
        Ok(self.provider.auth.headers(self.account)?.into_iter().fold(r, |r, (k, v)| r.header(k, v)))
    }
}

pub(crate) fn post(http: &Http, url: &str) -> Result<RequestBuilder> {
    http.post(url).map_err(|e| RouterError::new(Kind::Request, e.message))
}
pub(crate) fn get(http: &Http, url: &str) -> Result<RequestBuilder> {
    http.get(url).map_err(|e| RouterError::new(Kind::Request, e.message))
}
/// For short questions, not for chats.
pub(crate) async fn text(r: RequestBuilder) -> Result<String> {
    let r = r.timeout(Duration::from_secs(20)).send().await?;
    if r.status().is_success() { limited_text(r).await } else { Err(RouterError::read(r).await) }
}
pub(crate) async fn json(r: RequestBuilder) -> Result<Value> {
    serde_json::from_str(&text(r.header("accept", "application/json")).await?).map_err(|_| RouterError::provider("The reply of the provider is not JSON."))
}

/// All providers that can be used.
#[derive(Clone, Default)]
pub struct Registry(Vec<Arc<Provider>>);
impl Registry {
    /// Those that come with TwoRouter.
    pub fn standard(settings: &catalog::Settings) -> Self {
        catalog::all(settings).into_iter().fold(Registry::default(), Registry::with)
    }
    /// Adds a provider, or replaces the one with the same id.
    pub fn with(mut self, p: Provider) -> Self {
        let p = Arc::new(p);
        match self.0.iter_mut().find(|o| o.id == p.id) {
            Some(old) => *old = p,
            None => self.0.push(p),
        }
        self
    }
    pub fn get(&self, id: &str) -> Option<&Arc<Provider>> {
        self.0.iter().find(|p| p.id == id)
    }
    pub fn all(&self) -> &[Arc<Provider>] {
        &self.0
    }
}
