use crate::{Cx, Keeper};
use keeper_api::{CopyPinAttachments, PinAttachmentRow};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Keeper>) {
    r.job(copy);
}

/// A copied pin owns independent bytes. The row and fresh id exist first, so the same file
/// machinery can fetch or finish it. A missing source removes only the copied row.
async fn copy(cx: Cx, job: CopyPinAttachments) -> Result<()> {
    let files = cx.files();
    match files.copy(&job.from, job.from.file, &job.to, job.to.file).await {
        Ok(()) => Ok(()),
        Err(error) if error.code == "not_found" || error.code == "file.not_uploaded" => {
            cx.db()
                .unfiltered("remove a copied attachment whose source has not arrived")
                .tx(move |tx| tx.delete::<PinAttachmentRow>(&job.to.id))
                .await?;
            Ok(())
        }
        Err(error) => Err(error),
    }
}
