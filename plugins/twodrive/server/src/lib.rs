#![doc = include_str!("../README.md")]
mod access;
mod archives;
mod batches;
mod browse;
mod drives;
/// Browser and interactive-device HTTP helpers. `native_file_link` seals the exact transfer,
/// and `app`/`browser` both recheck it against the current user and node.
pub mod http;
mod idempotency;
mod mounts;
mod operations;
pub mod public;
mod sharing;
mod tables;
mod tables_ops;
mod transfers;
mod tree;
mod util;
mod zip;

use twodb_sdk::prelude::*;
use twodrive_api::Contract;

twodb_sdk::plugin!(TwoDrive, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<TwoDrive>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, TwoDrive>;

impl Plugin for TwoDrive {
    fn register(r: &mut Registrar<Self>) {
        r.http_api(http::app);
        tables::register(r);
        drives::register(r);
        browse::register(r);
        tree::register(r);
        transfers::register(r);
        sharing::register(r);
        tables_ops::register(r);
        batches::register(r);
        operations::register(r);
        archives::register(r);
        public::register(r);
        mounts::register(r);
    }
}
