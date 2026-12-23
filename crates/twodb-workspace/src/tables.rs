//! The kernel's own tables. They are synced, so apps have them offline, but only the server
//! changes them.
use db_sync::{Schema, Table};

/// `0` is never true, so every edit from a device is refused.
const SERVER_ONLY: &str = "0";

pub fn with_own(plugins: Schema) -> Schema {
    plugins
        // One row. The owner is a column here, so there is always exactly one.
        .table(Table::new("kernel__workspace", &["id"]).text("name").text("owner").rule(SERVER_ONLY))
        .table(Table::new("kernel__member", &["user"]).integer("joined").rule(SERVER_ONLY))
        .table(Table::new("kernel__space", &["id"]).text("name").rule(SERVER_ONLY))
}
