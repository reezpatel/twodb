#![doc = include_str!("../README.md")]
mod attachments;
mod browser;
mod checks;
mod data;
mod imports;
mod links;
mod methods;
mod store;
mod tables;

use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Keeper, "../plugin.toml");
type Cx = twodb_sdk::prelude::Cx<Keeper>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Keeper>;

pub(crate) fn now() -> i64 {
    keeper_core::now()
}
pub(crate) fn error(code: &'static str, message: impl Into<String>) -> Error {
    keeper_core::error(code, message)
}
pub(crate) fn invalid(message: impl Into<String>) -> Error {
    keeper_core::invalid(message)
}
pub(crate) fn not_found() -> Error {
    keeper_core::not_found()
}

impl Plugin for Keeper {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::CanonicalLinkRow>();
        r.table::<tables::LinkAssetRow>();
        r.table::<tables::BrowserStateRow>();
        r.table::<tables::BrowserChangeRow>();
        r.table::<tables::BrowserBatchRow>();
        r.table::<tables::BrowserReconcileRow>();
        r.table::<tables::ImportStateRow>();
        checks::register(r);
        data::register(r);
        attachments::register(r);
        links::register(r);
        methods::register(r);
        browser::register(r);
        imports::register(r);
    }
}
