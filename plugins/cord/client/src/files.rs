//! Files of messages, and pictures of people and groups. They wait on the device until the server has them.
use crate::{Cord, background::remember, methods::{self, blocking, ours, read}, store::Edit};
use cord_api::*;
use cord_core::{chats, invalid, messages, not_found, people, store::Rows};
use serde_json::Value as Json;
use std::{io::Read, path::PathBuf};
use twodb_client::{FileVersion, NewFile, OpenFile, RowAt};
use twodb_contract::{Request, prelude::*};

/// A file on this device that a request needs.
#[derive(Debug, Clone)]
pub struct FileToSend {
    /// The id of the attachment, or `picture`.
    pub of: String,
    pub path: PathBuf,
}
fn unreadable(e: std::io::Error) -> Error {
    Error { detail: Some(e.to_string()), ..Error::new("file.unreadable", "This file cannot be read.") }
}

impl Cord {
    /// Sends a message with these files, one for each attachment, in the same order. Works without a network. They are copied,
    /// encrypted. `size` and `file` of the attachments are set here. It takes as long as reading them, so do not call it on the thread that draws the
    /// screen.
    pub fn send_with_files(&self, r: SendMessage, files: Vec<impl Read>) -> Result<MessageInfo> {
        if r.attachments.len() != files.len() {
            return Err(invalid("Each file needs an attachment."));
        }
        // Before anything is copied. The rules are checked again with the message.
        self.w.read(|rows| cord_core::checks::chat_of(&crate::store::Copy(rows), r.message.chat_id).and_then(|c| cord_core::checks::may_write(&crate::store::Copy(rows), c.id))).map_err(ours)?;
        // Sent again, e.g. after the app was closed in between.
        if let Some(m) = self.w.read(|rows| rows.get::<MessageRow>(&r.message.id)).map_err(ours)? {
            return self.w.read(|rows| messages::info(&crate::store::Copy(rows), m.id));
        }
        let mut r = r;
        let mut new = vec![];
        for (a, from) in r.attachments.iter_mut().zip(files) {
            match self.w.add_file(from, &a.kind) {
                Ok(f) => {
                    (a.file, a.size) = (Some(f.id), f.size() as i64);
                    new.push(f);
                }
                Err(e) => {
                    new.into_iter().for_each(|f| self.w.drop_file(f));
                    return Err(e);
                }
            }
        }
        let rows = r.attachments.clone();
        let done = self.w.edit(|tx| {
            let info = methods::send(&Edit(tx), r)?;
            for (f, a) in new.iter().zip(&rows) {
                tx.send_file(f, a)?;
            }
            remember(tx, rows.iter().map(|a| a.id))?;
            Ok(info)
        });
        if done.is_err() {
            new.into_iter().for_each(|f| self.w.drop_file(f));
        }
        done.map_err(ours)
    }

    /// A picture of the user. None takes it away.
    pub fn save_my_picture(&self, picture: Option<(impl Read, &str)>) -> Result<()> {
        self.with_picture(picture, |s, file| {
            let me = s.get::<PersonRow>(&s.user()?)?.ok_or_else(not_found)?;
            people::save_person(s, SavePerson { about: me.about, picture: file })?;
            s.get::<PersonRow>(&me.id)?.ok_or_else(not_found)
        })
    }
    /// A picture of a group.
    pub fn save_group_picture(&self, chat: Id<ChatRow>, picture: Option<(impl Read, &str)>) -> Result<()> {
        self.with_picture(picture, |s, file| {
            let c = cord_core::checks::chat_of(s, chat)?;
            chats::save_chat(s, SaveChat { chat: ChatRow { picture: file, ..c } })?;
            cord_core::checks::chat_of(s, chat)
        })
    }
    fn with_picture<R: Row + twodb_contract::Synced>(&self, picture: Option<(impl Read, &str)>, f: impl FnOnce(&Edit, Option<FileId>) -> Result<R>) -> Result<()> {
        let new: Option<NewFile> = picture.map(|(from, kind)| self.w.add_file(from, kind)).transpose()?;
        let done = self.w.edit(|tx| {
            let row = f(&Edit(tx), new.as_ref().map(|n| n.id))?;
            new.as_ref().map_or(Ok(()), |n| tx.send_file(n, &row))
        });
        if let (Err(_), Some(new)) = (&done, new) {
            self.w.drop_file(new);
        }
        done.map_err(ours)
    }

    /// For screens: `cord.message.send` with files for its attachments, and `cord.person.save` and `cord.chat.save` with a new
    /// `picture`, whose kind has to be given as `kind` beside the other fields.
    pub async fn call_json_with_files(&self, method: &str, params: Json, files: Vec<FileToSend>) -> Result<Json> {
        let (me, open) = (self.clone(), |f: &FileToSend| std::fs::File::open(&f.path).map_err(unreadable));
        let mut params = params;
        let kind = params.as_object_mut().and_then(|p| p.remove("kind")).and_then(|k| k.as_str().map(String::from)).unwrap_or("image/jpeg".into());
        match method {
            <SendMessage as Request>::NAME => {
                let r = read::<SendMessage>(params)?;
                blocking(move || {
                    let of = |a: &AttachmentRow| files.iter().find(|f| f.of == a.id.to_string()).ok_or_else(|| invalid("Each attachment needs a file."));
                    let files = r.attachments.iter().map(|a| of(a).and_then(open)).collect::<Result<Vec<_>>>()?;
                    serde_json::to_value(me.send_with_files(r, files)?).map_err(Error::internal)
                })
                .await
            }
            <SavePerson as Request>::NAME | <SaveChat as Request>::NAME => {
                let [file] = files.try_into().map_err(|_| invalid("There is one picture."))?;
                let chat = if method == <SaveChat as Request>::NAME { Some(read::<SaveChat>(params)?.chat.id) } else { None };
                blocking(move || {
                    let picture = Some((open(&file)?, &*kind));
                    match chat {
                        Some(chat) => me.save_group_picture(chat, picture),
                        None => me.save_my_picture(picture),
                    }
                })
                .await
                .map(|_| Json::Null)
            }
            _ => Err(Error::new("invalid_params", "This method takes no files.")),
        }
    }

    /// Fetches it first if it is not on the device.
    pub async fn open_file(&self, a: &AttachmentRow, version: FileVersion) -> Result<OpenFile> {
        self.w.open_file(&RowAt::of(a), a.file.ok_or_else(not_found)?, version).await
    }
}
