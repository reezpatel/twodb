#[path = "../common/contracts.rs"]
mod contracts;
use contracts::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\ncapabilities = ['kv']\nscope.spaces = 'none'");

impl Plugin for Second {
    fn register(_: &mut Registrar<Self>) {}
}

// Every feature asks for its capability like this.
fn database<P: twodb_sdk::Has<twodb_sdk::capability::Db>>(_: Cx<P>) {}
fn store<P: twodb_sdk::Has<twodb_sdk::capability::Kv>>(_: Cx<P>) {}
fn f(cx: Cx<Second>) {
    store(cx.clone());
    cx.connect();
    database(cx);
}
// `db` alone is not enough for these.
async fn g(cx: Cx<Second>, tx: &Tx<'_, Second>) {
    tx.runtime();
    let _ = cx.foreign_sql(Default::default()).await;
}
fn main() {
    let _ = (f, g);
}
