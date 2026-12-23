#[path = "../common/contracts.rs"]
mod contracts;
use contracts::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\n\nscope.spaces = 'none'");

impl Plugin for Second {
    fn register(_: &mut Registrar<Self>) {}
}

async fn f(cx: Cx<Second>) {
    let _ = cx.call(example_api::CountItems).await;
}
fn main() {
    let _ = f;
}
