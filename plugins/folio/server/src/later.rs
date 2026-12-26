//! Methods of later phases. The kernel wants all of the contract to be there.
use crate::{Cx, Folio};
use folio_api::*;
use twodb_sdk::prelude::*;

pub fn not_yet() -> Error {
    Error::new("folio.not_yet", "Folio cannot do this yet.")
}

pub fn register(r: &mut Registrar<Folio>) {
    macro_rules! later {
        ($($method:ty)*) => { $(r.method(async |_: Cx, _: $method| Err(not_yet()));)* };
    }
    later! {
        StartExport GetExport
        CreateDatabase GetDatabase AddColumn ChangeColumn PreviewColumn ConvertColumn DeleteColumn UndoColumn SaveChoices SaveView DeleteView
        ListRows GroupRows SaveRows TrashRows RestoreRows OpenRow CheckFormula RunSql
    }
}
