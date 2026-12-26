//! Files. New ones wait on the device until the server has them.
use crate::{Engage, methods::blocking, store::{Copy, Edit}};
use engage_api::*;
use engage_core::rules::{drafts, not_found, now, store::{Changes, Rows, Table}};
use std::io::Read;
use twodb_client::{FileVersion, OpenFile, RowAt};
use twodb_contract::prelude::*;

impl Engage {
    /// Copies the file, encrypted, and makes the row for it.
    fn with_file<R: Table>(&self, from: impl Read, kind: &str, f: impl FnOnce(&Edit, FileId, i64) -> Result<R>) -> Result<R> {
        let new = self.w.add_file(from, kind)?;
        let done = self.edit(&[], |s, tx| {
            let row = f(s, new.id, new.size() as i64)?;
            tx.send_file(&new, &row)?;
            Ok(row)
        });
        if done.is_err() {
            self.w.drop_file(new);
        }
        done
    }
    /// Adds a file to a draft. Works without a network; the mail is sent once its files have arrived. `kind` looks like
    /// `image/png`. It takes as long as reading the file, so do not call it on the thread that draws the screen.
    pub fn add_draft_file(&self, draft: Id<DraftRow>, name: &str, kind: &str, from: impl Read) -> Result<DraftFileRow> {
        // Before the file is copied.
        self.w.read(|r| Copy(r).get::<DraftRow>(&draft)?.ok_or_else(not_found))?;
        self.with_file(from, kind, |s, file, size| {
            drafts::add_file(s, DraftFileRow { draft_id: draft, id: Id::new(), name: name.trim().into(), kind: kind.into(), size, content_id: None, file: Some(file), copy_of: None })
        })
    }
    pub fn set_photo(&self, contact: Id<ContactRow>, kind: &str, from: impl Read) -> Result<ContactRow> {
        self.with_file(from, kind, |s, file, _| s.edit(&contact, |c: &mut ContactRow| (c.photo, c.edited_at) = (Some(file), now())).map_err(engage_core::rules::ours))
    }
    /// A picture or another part of an MMS that was taken over with [`take_sms`](Engage::take_sms). `position` is its place in the
    /// message, so adding it twice does nothing.
    pub fn add_sms_file(&self, sms: Id<SmsRow>, position: u32, kind: &str, from: impl Read) -> Result<SmsFileRow> {
        let id = Id::derived("engage.sms_file", &format!("{sms}/{position}"));
        let there = self.w.read(|r| {
            Copy(r).get::<SmsRow>(&sms)?.ok_or_else(not_found)?;
            Copy(r).get::<SmsFileRow>(&(sms, id))
        })?;
        if let Some(f) = there {
            return Ok(f);
        }
        self.with_file(from, kind, |s, file, size| {
            let row = SmsFileRow { sms_id: sms, id, kind: kind.into(), size, file };
            s.insert(&row).map(|_| row)
        })
    }

    /// Fetches it first if it is not on the device.
    pub async fn open_draft_file(&self, row: &DraftFileRow, version: FileVersion) -> Result<OpenFile> {
        self.w.open_file(&RowAt::of(row), row.file.ok_or_else(not_found)?, version).await
    }
    pub async fn open_sms_file(&self, row: &SmsFileRow, version: FileVersion) -> Result<OpenFile> {
        self.w.open_file(&RowAt::of(row), row.file, version).await
    }
    pub async fn open_photo(&self, row: &ContactRow, version: FileVersion) -> Result<OpenFile> {
        self.w.open_file(&RowAt::of(row), row.photo.ok_or_else(not_found)?, version).await
    }
    /// If nobody opened it before, the server takes it out of the mail first.
    pub async fn open_attachment(&self, message: Id<MessageRow>, id: Id<AttachmentRow>, version: FileVersion) -> Result<OpenFile> {
        let row = || {
            let w = self.w.clone();
            blocking(move || w.read(|r| Copy(r).get::<AttachmentRow>(&(message, id))?.ok_or_else(not_found)))
        };
        let mut a = row().await?;
        if a.file.is_none() {
            self.w.call_in(OpenAttachment { message, id, image: None }, &[]).await?;
            self.w.sync_now().await?;
            a = row().await?;
        }
        self.w.open_file(&RowAt::of(&a), a.file.ok_or_else(not_found)?, version).await
    }
}
