//! What happens by itself. Nothing is asked in intervals: everything here follows a change on the device.
use crate::{Cord, methods::blocking, refused::was_sent_after_all, store::Edit};
use cord_api::*;
use cord_core::{messages, store::Rows};
use std::{collections::BTreeSet, time::Duration};
use twodb_client::Tx;
use twodb_contract::prelude::*;

/// Attachments whose files the others were not told about yet.
const SENDING: &str = "cord.sending";
const TABLES: [&str; 3] = ["cord__message", "cord__attachment", "cord__receipt"];

type Attachments = BTreeSet<Id<AttachmentRow>>;
fn waiting(note: Option<String>) -> Attachments {
    note.and_then(|n| serde_json::from_str(&n).ok()).unwrap_or_default()
}
pub(crate) fn remember(tx: &Tx, new: impl Iterator<Item = Id<AttachmentRow>>) -> Result<()> {
    let mut all = waiting(tx.note(SENDING)?);
    all.extend(new);
    save(tx, &all)
}
fn save(tx: &Tx, all: &Attachments) -> Result<()> {
    let text = serde_json::to_string(all).map_err(Error::internal)?;
    tx.set_note(SENDING, Some(&*text).filter(|_| !all.is_empty()))
}

impl Cord {
    pub(crate) fn start_background(&self) {
        let me = self.clone();
        tokio::spawn(async move {
            let Ok(mut changes) = me.w.watch(&TABLES) else { return };
            let mut states = me.w.watch_state();
            let mut asked = false;
            loop {
                let state = states.borrow_and_update().clone();
                let online = state.last_sync.is_some() && state.problem.is_none();
                if online && !asked {
                    asked = true;
                    me.know_oneself().await;
                }
                if let Err(e) = me.after_sync(online).await {
                    tracing::debug!(code = %e.code, detail = e.detail, "not done yet: {e}");
                }
                tokio::select! {
                    t = changes.next() => if t.is_none() { return },
                    s = states.changed() => if s.is_err() { return },
                }
                // Several messages often come together.
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        });
    }

    /// In a new workspace, the server makes the list of people when somebody opens an app.
    async fn know_oneself(&self) {
        let w = self.w.clone();
        let known = blocking(move || w.read(|r| r.get::<PersonRow>(&r.user()))).await;
        if matches!(known, Ok(None)) && self.w.call_in(Start {}, &[]).await.is_ok() {
            let _ = self.w.sync_now().await;
        }
    }

    async fn after_sync(&self, files: bool) -> Result<()> {
        let me = self.clone();
        blocking(move || {
            me.delete_what_was_sent()?;
            me.arrived()
        })
        .await?;
        if files { self.tell_of_files().await } else { Ok(()) }
    }
    /// Two ticks for those who wrote what is on this device now.
    pub(crate) fn arrived(&self) -> Result<()> {
        let news = self.w.read(|r| {
            let me = r.user();
            let mut news = vec![];
            for c in r.all(ChatRow::query())? {
                let old = r.get::<ReceiptRow>(&(c.id, me))?.map_or(0, |r| r.delivered);
                let of_others = MessageRow::query().filter(MessageRow::CHAT_ID.eq(c.id)).filter(MessageRow::NUMBER.gt(old)).filter(MessageRow::SENDER_ID.ne(me));
                if let Some(number) = r.first(of_others.order(MessageRow::NUMBER.desc()))?.and_then(|m| m.number) {
                    news.push(Arrived { chat: c.id, number });
                }
            }
            Ok::<_, Error>(news)
        })?;
        if news.is_empty() { Ok(()) } else { self.w.edit(|tx| messages::mark_arrived(&Edit(tx), MarkArrived { chats: news })) }
    }
    /// See `delete_message`: the server had it already.
    fn delete_what_was_sent(&self) -> Result<()> {
        let refused = self.w.refused()?;
        for r in refused.iter().filter(|r| was_sent_after_all(r)) {
            let Some(id) = r.at.key.first().and_then(|k| k.parse().ok()) else { continue };
            self.w.edit(|tx| {
                let s = Edit(tx);
                if s.get::<MessageRow>(&id)?.is_some_and(|m| m.deleted_at.is_none()) { messages::delete(&s, DeleteMessage { id }) } else { Ok(()) }
            })?;
        }
        self.forget_silent()
    }
    /// Tells the server which files have arrived, so the others can open them.
    async fn tell_of_files(&self) -> Result<()> {
        let w = self.w.clone();
        let ready = blocking(move || {
            let all = w.read(|r| Ok::<_, Error>(waiting(r.note(SENDING)?)))?;
            if all.is_empty() {
                return Ok(vec![]);
            }
            let sending: Vec<_> = w.uploads()?.into_iter().map(|u| u.file).collect();
            w.read(|r| {
                let rows = all.into_iter().map(|id| Ok::<_, Error>((id, r.get::<AttachmentRow>(&id)?)));
                rows.filter(|x| x.as_ref().map_or(true, |(_, a)| a.as_ref().is_none_or(|a| a.file.is_none_or(|f| !sending.contains(&f))))).collect::<Result<Vec<_>>>()
            })
        })
        .await?;
        for (id, row) in ready {
            if row.is_some_and(|a| !a.arrived) {
                match self.w.call_in(Uploaded { attachment: id }, &[]).await {
                    Ok(()) => {}
                    // It was deleted meanwhile.
                    Err(e) if e.code == "cord.not_found" => {}
                    Err(e) if e.code == "server.unreachable" => return Err(e),
                    // Tried again after the next change, and at the next start. The others go on.
                    Err(e) => {
                        tracing::debug!(code = %e.code, detail = e.detail, "the others do not know of a file yet: {e}");
                        continue;
                    }
                }
            }
            let w = self.w.clone();
            blocking(move || {
                w.edit(|tx| {
                    let mut all = waiting(tx.note(SENDING)?);
                    if all.remove(&id) { save(tx, &all) } else { Ok(()) }
                })
            })
            .await?;
        }
        Ok(())
    }

    /// For work in the background with a time limit, such as WorkManager on Android: syncs, sends files, and tells the others
    /// about them. False if there is more to do.
    pub async fn sync_for(&self, limit: Duration) -> Result<bool> {
        let work = async {
            // It has its own limit, and says whether everything is done.
            let done = self.w.sync_for(limit).await?;
            self.after_sync(true).await?;
            if self.w.state().unsent { self.w.sync_now().await? }
            Ok(done)
        };
        tokio::time::timeout(limit, work).await.unwrap_or(Ok(false))
    }
}
