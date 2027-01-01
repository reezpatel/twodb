//! Every sync edit, including one sent by an old app, runs the same typed checks as a local edit.
use crate::Unpack;
use twodb_sdk::prelude::*;
use unpack_api::*;
use unpack_core::checks::Checked;

pub fn register(r: &mut Registrar<Unpack>) {
    macro_rules! check { ($($row:ty)*) => {$(r.check(|tx, c: &Change<$row>| <$row>::check(&crate::store::Store(tx), c.old.as_ref(), c.new.as_ref()));)*}; }
    check! { LocationRow ItemRow ItemPhotoRow LabelClaimRow LabelBatchRow LabelHistoryRow ActivityRow BinRow BinItemRow }
}
