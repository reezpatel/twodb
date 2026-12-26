use crate::{Cx, Keeper, Tx, store::Store};
use keeper_api::*;
use keeper_core::{
    mutations,
    store::{Changes, Rows},
};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Keeper>) {
    r.method(|cx, request| run(cx, |s| data(s, request)));
    r.method(|cx, request| run(cx, |s| edit(s, request)));
}

async fn run<T: Send + 'static>(cx: Cx, f: impl FnOnce(&Store) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(move |tx: &Tx| f(&Store(tx))).await
}

/// Owner/membership-filtered reads live in core so native repositories return the same projection.
pub fn data(s: &impl Rows, request: Data) -> Result<KeeperData> {
    mutations::data(s, request)
}

/// Web and offline writes deliberately share this function. Sync reaches the same table checks
/// directly; there is no RPC-only provenance or projection policy.
pub fn edit(s: &impl Changes, request: Edit) -> Result<()> {
    mutations::edit(s, request)
}
