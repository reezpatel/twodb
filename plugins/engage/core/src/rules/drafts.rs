//! Mails that are being written.
use super::{DAY, already_sent, checks, error, invalid, not_found, now, preference_id, store::{Changes, Rows, delete as remove}};
use engage_api::*;
use twodb_contract::prelude::*;

pub fn files_of(s: &impl Rows, id: Id<DraftRow>) -> Result<Vec<DraftFileRow>> {
    s.all(DraftFileRow::query().filter(DraftFileRow::DRAFT_ID.eq(id)))
}

pub fn list(s: &impl Rows, _: ListDrafts) -> Result<Vec<DraftDetails>> {
    let accounts: Vec<_> = s.all(AccountRow::query())?.into_iter().map(|a| a.id).collect();
    let all = s.all(DraftRow::query().filter(DraftRow::STATE.ne("sent")).order(DraftRow::EDITED_AT.desc()))?;
    let mine = all.into_iter().filter(|d| accounts.contains(&d.account_id));
    mine.map(|draft| Ok(DraftDetails { files: files_of(s, draft.id)?, draft })).collect()
}

pub fn save(s: &impl Changes, r: SaveDraft) -> Result<DraftRow> {
    let user = s.user()?;
    let old = s.get::<DraftRow>(&r.draft.id)?;
    let mut new = DraftRow { owner_id: user, state: "draft".into(), send_at: None, problem: None, edited_at: now(), ..r.draft };
    // It may have been removed in the settings while this was written.
    new.identity_id = new.identity_id.filter(|i| matches!(s.get::<IdentityRow>(&(new.account_id, *i)), Ok(Some(_))));
    let Some(old) = old else {
        if r.read_at.is_some() || s.was_sent(new.id)? {
            return Err(not_found());
        }
        s.insert(&new)?;
        return Ok(new);
    };
    if ["queued", "sending", "sent"].contains(&&*old.state) {
        return Err(already_sent());
    }
    if r.read_at != Some(old.edited_at) {
        // The answer to the last try may have got lost.
        let same = DraftRow { edited_at: old.edited_at, ..new.clone() } == old;
        return if same { Ok(old) } else { Err(error("engage.draft_changed", "This draft was changed on another device.")) };
    }
    new.edited_at = now().max(old.edited_at + 1);
    s.edit(&old.id, |d: &mut DraftRow| *d = new)
}

/// Takes a file away, or adds its row. Only the server can fill in a copy of a file that is forwarded.
pub fn attach(s: &impl Changes, r: Attach) -> Result<()> {
    if !r.remove {
        return add_file(s, r.file).map(drop);
    }
    let key = (r.file.draft_id, r.file.id);
    // It may never have arrived.
    if s.get::<DraftFileRow>(&key)?.is_some() { s.delete::<DraftFileRow>(&key) } else { Ok(()) }
}
/// The row as it is there now.
pub fn add_file(s: &impl Changes, mut new: DraftFileRow) -> Result<DraftFileRow> {
    let draft: DraftRow = s.get(&new.draft_id)?.ok_or_else(not_found)?;
    if let Some(of) = new.copy_of {
        // The size is the one of the file, whatever the caller says.
        let a = checks::attachment(s, draft.about, of)?.ok_or_else(not_found)?;
        (new.size, new.kind, new.file) = (a.size, a.kind, Some(FileId::new()));
    }
    if let Some(old) = s.get::<DraftFileRow>(&(new.draft_id, new.id))? {
        return if (old.copy_of, old.size) == (new.copy_of, new.size) { Ok(old) } else { Err(invalid("There is another file with this id.")) };
    }
    s.insert(&new)?;
    Ok(new)
}

/// Queues it.
pub fn send<S: Changes>(s: &S, r: SendDraft) -> Result<DraftRow> {
    let id = r.id;
    let old: DraftRow = s.get(&id)?.ok_or_else(not_found)?;
    checks::has_people(&old)?;
    if ["sending", "sent"].contains(&&*old.state) {
        return Err(already_sent());
    }
    let at = match r.at {
        Some(at) if at > now() + 366 * DAY => return Err(invalid("A mail can wait for up to a year.")),
        Some(at) => Some(at.max(now())),
        // The seconds for undoing begin when the server has it.
        None if S::ON_DEVICE => None,
        None => Some(now() + undo_time(s, s.user()?)?),
    };
    s.edit(&id, |d: &mut DraftRow| (d.state, d.send_at, d.problem) = ("queued".into(), at, None))
}
pub fn undo(s: &impl Changes, r: UndoSend) -> Result<DraftRow> {
    let old: DraftRow = s.get(&r.id)?.ok_or_else(not_found)?;
    match &*old.state {
        "queued" => s.edit(&r.id, |d: &mut DraftRow| (d.state, d.send_at, d.problem, d.edited_at) = ("draft".into(), None, None, now().max(d.edited_at + 1))),
        "sending" | "sent" => Err(already_sent()),
        // It is one already.
        _ => Ok(old),
    }
}
pub fn delete(s: &impl Changes, r: DeleteDraft) -> Result<()> {
    remove::<DraftRow>(s, r.id)
}

/// In milliseconds.
pub fn undo_time(s: &impl Rows, user: UserId) -> Result<i64> {
    Ok(s.get(&preference_id(user))?.map_or(10, |p: PreferenceRow| p.undo_seconds).clamp(0, 600) * 1000)
}
