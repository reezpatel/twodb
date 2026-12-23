#![doc = include_str!("../../README.md")]
mod accounts;
mod chat;
mod http;
mod quotas;
mod tables;
mod usage;

use std::sync::{LazyLock, OnceLock};
use tables::{ConnectionRow, ModelRow, QuotaRow, RequestRow, ToolDayRow, UsageDayRow};
use twodb_sdk::prelude::*;
use tworouter_api::ListProviders;
use tworouter_core::{ModelsDev, Registry, RouterError, Settings};

twodb_sdk::plugin!(TwoRouter, "../plugin.toml");

static REGISTRY: OnceLock<Registry> = OnceLock::new();
static MODELS_DEV: LazyLock<ModelsDev> = LazyLock::new(ModelsDev::default);

/// Uses other providers than [`Registry::standard`]. Only works before the server starts, and once.
pub fn use_registry(r: Registry) {
    let _ = REGISTRY.set(r);
}
/// What the admin of the server decides. `antigravity_secret` is needed to sign in to Antigravity.
pub fn configure(antigravity_secret: Option<String>) {
    use_registry(Registry::standard(&Settings { antigravity_secret }));
}
fn registry() -> &'static Registry {
    REGISTRY.get_or_init(|| Registry::standard(&Settings::default()))
}

impl Plugin for TwoRouter {
    fn register(r: &mut Registrar<Self>) {
        r.table::<ConnectionRow>();
        r.table::<ModelRow>();
        r.table::<QuotaRow>();
        r.table::<RequestRow>();
        r.table::<UsageDayRow>();
        r.table::<ToolDayRow>();
        r.method(async |_, _: ListProviders| Ok(accounts::providers()));
        r.method(accounts::list);
        r.method(accounts::create);
        r.method(accounts::update);
        r.method(accounts::delete);
        r.method(accounts::test);
        r.method(accounts::start_sign_in);
        r.method(accounts::finish_sign_in);
        r.method(accounts::list_models);
        r.method(accounts::refresh_models);
        r.method(accounts::all_models);
        r.method(quotas::list);
        r.method(quotas::refresh);
        r.method(usage::report);
        r.method(usage::latest);
        r.method(usage::tools);
        r.method(usage::log_tool);
        r.method(chat::complete);
        r.method(chat::transcribe);
        r.stream(chat::stream);
        r.http_api(http::answer);
        r.every("quotas", Duration::from_secs(30 * 60), quotas::refresh_all);
        r.every("models", Duration::from_secs(24 * 3600), accounts::refresh_all_models);
        r.every("clean-up", Duration::from_secs(24 * 3600), usage::clean_up);
    }
}

/// The same codes as over HTTP, with ours in front.
fn told(e: RouterError) -> Error {
    Error::new(format!("tworouter.{}", e.code()), e.message)
}
fn error(code: &'static str, message: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
