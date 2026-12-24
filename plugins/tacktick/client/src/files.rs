//! Files on tickets. They wait on the device until the server has them.
use crate::{Tacktick, store::Edit};
use std::io::Read;
use tacktick_api::*;
use tacktick_core::{find, now, store::Changes};
use twodb_client::{FileVersion, OpenFile, RowAt};
use twodb_contract::prelude::*;

impl Tacktick {
    /// Copies the file, encrypted, and adds it to the ticket. Works without a network. `kind` looks like `image/png`. It takes
    /// as long as reading the file, so do not call it on the thread that draws the screen.
    pub fn add_file(&self, ticket: &str, name: &str, kind: &str, from: impl Read) -> Result<TicketFileRow> {
        // Before the file is copied.
        self.w.read(|r| find::ticket(&crate::store::Copy(&r.in_spaces(&[])), ticket).map(drop))?;
        let new = self.w.add_file(from, kind)?;
        let done = self.w.edit(|tx| {
            let tx = tx.in_spaces(&[]);
            let edit = Edit::new(&tx)?;
            let id = find::ticket(&edit, ticket)?.0.id;
            let row = TicketFileRow { ticket_id: id, id: Id::new(), name: name.trim().into(), kind: kind.into(), size: new.size() as i64, file: Some(new.id), added_by: tx.user(), added_at: now() };
            edit.insert(&row)?;
            tx.send_file(&new, &row)?;
            edit.finish().map(|_| row)
        });
        if done.is_err() {
            self.w.drop_file(new);
        }
        done
    }
    /// Fetches it first if it is not on the device.
    pub async fn open_file(&self, row: &TicketFileRow, version: FileVersion) -> Result<OpenFile> {
        let file = row.file.ok_or_else(tacktick_core::gone)?;
        self.w.open_file(&RowAt::of(row), file, version).await
    }
}
