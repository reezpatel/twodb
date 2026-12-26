#![doc = include_str!("../README.md")]
mod calc;
mod columns;
mod copy;
mod databases;
mod export;
mod files;
mod here;
mod links;
mod live;
mod pages;
mod rows;
mod search;
mod sql;
mod store;
mod table;
mod tables;
mod trash;
mod upkeep;
mod write;

use folio_api::Contract;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Folio, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Folio>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Folio>;

impl Plugin for Folio {
    fn register(r: &mut Registrar<Self>) {
        tables::register(r);
        pages::register(r);
        write::register(r);
        databases::register(r);
        columns::register(r);
        rows::register(r);
        trash::register(r);
        copy::register(r);
        files::register(r);
        export::register(r);
        search::register(r);
        live::register(r);
        sql::register(r);
        upkeep::register(r);
    }
}
