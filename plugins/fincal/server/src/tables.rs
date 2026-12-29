//! Server-only market data and failure state. These rows never sync to native devices.
use fincal_api::*;
use twodb_sdk::prelude::*;

#[table(visible = "server", index = "instrument_id, day")]
pub struct PriceRow {
    #[id]
    pub instrument_id: Id<InstrumentRow>,
    #[id]
    pub day: String,
    pub price: i64,
}

#[table(visible = "server", index = "source, code")]
pub struct ListingRow {
    pub id: Id<ListingRow>,
    pub source: String,
    pub code: String,
    #[index]
    pub isin: Option<String>,
    #[index]
    pub name: String,
    pub kind: String,
    pub price: i64,
    pub day: String,
}

#[table(visible = "server")]
pub struct PriceFailureRow {
    #[id]
    pub source: String,
    #[id]
    pub day: String,
    pub attempts: u32,
    pub last_error: String,
}
