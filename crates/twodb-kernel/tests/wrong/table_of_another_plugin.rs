mod example_api {
    use twodb_contract::prelude::*;
    contract!("example", tables = [ItemRow]);
    #[table(sync, visible = "workspace")]
    pub struct ItemRow {
        pub id: Id<ItemRow>,
        pub title: String,
    }
}
mod second_api {
    twodb_contract::contract!("second");
}
use example_api::ItemRow;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\nrequires = ['example-api@^0.1']\ncapabilities = ['db']\nscope.spaces = 'none'");
impl Plugin for Second {
    fn register(r: &mut Registrar<Self>) {
        r.table::<ItemRow>();
    }
}
async fn f(cx: Cx<Second>) {
    let _ = cx.db().all(ItemRow::query()).await;
}

twodb_sdk::plugin!(Example, inline = "id = 'example'\nversion = '0.1.0'\nscope.spaces = 'none'");
async fn g(cx: Cx<Example>) {
    let _ = cx.db(); // not in `capabilities`
}
fn main() {
    let _ = (f, g);
}
