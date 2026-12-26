mod example_api {
    use twodb_contract::prelude::*;
    contract!("example", tables = [ItemRow, OtherRow]);
    #[table(sync, visible = "workspace")]
    pub struct ItemRow {
        pub id: Id<ItemRow>,
        pub title: String,
        pub made_at: i64,
        pub seen_at: i64,
        pub done_at: Option<i64>,
    }
    #[table(sync, visible = "workspace")]
    pub struct OtherRow {
        pub id: Id<OtherRow>,
        pub made_at: i64,
        pub text: String,
    }
}
use example_api::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Example, inline = "id = 'example'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");

#[table(visible = "server")]
struct LocalRow {
    id: Id<LocalRow>,
    text: String,
}

impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.search::<ItemRow>().text(OtherRow::TEXT); // it has another id
        r.search::<ItemRow>().text(ItemRow::MADE_AT);
        r.search::<LocalRow>().text(LocalRow::TEXT); // possible
        r.search::<LocalRow>().text(ItemRow::TITLE);
    }
}

fn main() {
    let _ = ItemRow::MADE_AT.gt_column(ItemRow::SEEN_AT);
    let _ = ItemRow::MADE_AT.gt_column(OtherRow::MADE_AT);
    let _ = ItemRow::MADE_AT.gt_column(ItemRow::TITLE);
    let _ = ItemRow::MADE_AT.is_null();
    let _ = ItemRow::MADE_AT.starts_with("1");
}
