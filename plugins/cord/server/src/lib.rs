#![doc = include_str!("../README.md")]
mod calls;
mod follow;
mod forward;
mod live;
mod methods;
mod push;
mod rooms;
mod store;
mod tables;
mod upkeep;

pub use push::{Browsers, Pusher, use_pusher};
pub use rooms::{LiveKit, Rooms, calls_address, configure, use_rooms};

use cord_api::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Cord, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Cord>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Cord>;

impl Plugin for Cord {
    fn register(r: &mut Registrar<Self>) {
        r.retired_table(cord_core::migration::RETIRED_FOLLOWING_TABLE);
        r.migration(cord_core::migration::REMOVE_THREADS);
        r.table::<tables::GoneRow>();
        r.table::<tables::MentionRow>();
        r.table::<tables::SeenRow>();
        r.table::<tables::CallSideRow>();
        r.table::<tables::ForwardedRow>();
        r.search::<MessageRow>().text(MessageRow::TEXT);
        store::register(r);
        follow::register(r);
        methods::register(r);
        live::register(r);
        calls::register(r);
        push::register(r);
        upkeep::register(r);
    }
}
