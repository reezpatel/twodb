#![doc = include_str!("../README.md")]
mod exports;
mod follow;
mod jobs;
mod methods;
mod prices;
mod store;
mod tables;

use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Fincal, "../plugin.toml");
type Cx = twodb_sdk::prelude::Cx<Fincal>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Fincal>;

impl Plugin for Fincal {
    fn register(r: &mut Registrar<Self>) {
        r.share_table(fincal_core::migration::SUGGESTION_TABLE, fincal_core::migration::OWNER_SUGGESTIONS);
        r.table::<tables::PriceRow>();
        r.table::<tables::ListingRow>();
        r.table::<tables::PriceFailureRow>();
        store::register(r);
        follow::register(r);
        methods::register(r);
        prices::register(r);
        jobs::register(r);
    }
}
