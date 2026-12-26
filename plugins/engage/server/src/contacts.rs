//! Contacts, with their values and groups in rows of their own. Those with an account are kept the same there.
use crate::{Cx, Engage, files::{picture, save as save_file}, outbox, store::Store, tables::{PushRow, RemoteContactRow, RemoteGroupRow}, upkeep::some};
use engage_api::*;
use engage_core::rules::{contacts::{groups_of, to_merge, touch_groups, values_of, whole}, not_found, now};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(merge);
}

/// The first one gets everything it does not have. The others go away, also at their providers.
async fn merge(cx: Cx, r: MergeContacts) -> Result<Contact> {
    // With the eyes of the user, so that nobody merges what is not theirs.
    let all = cx.db().tx(move |tx| to_merge(&Store(tx), &r)).await?;
    let ids: Vec<_> = all.iter().map(|c| c.id).collect();
    // A file belongs to one row, so the picture is copied before its contact goes.
    let mut photo = None;
    if all[0].photo.is_none()
        && let Some((c, f)) = all.iter().find_map(|c| Some((c, c.photo?)))
    {
        match cx.files().unfiltered("the picture of a contact that is merged").read(c, f).await {
            Ok(bytes) => photo = picture(&bytes).map(|kind| (FileId::new(), kind, bytes)),
            Err(e) => warn!(contact = %c.id, "the picture of a contact cannot be read: {}", e.code),
        }
    }
    let (user, file) = (cx.user()?, photo.as_ref().map(|p| p.0));
    let merged = cx
        .db()
        .unfiltered("contacts are merged")
        .tx(move |tx| {
            let s = Store(tx);
            let mut all = vec![];
            for id in &ids {
                all.push(tx.get(id)?.filter(|c: &ContactRow| c.owner_id == user).ok_or_else(not_found)?);
            }
            let mut new = all[0].clone();
            let rest = &all[1..];
            let fill = |t: &mut String, of: fn(&ContactRow) -> &String| {
                if t.is_empty() {
                    *t = rest.iter().map(of).find(|v| !v.is_empty()).cloned().unwrap_or_default();
                }
            };
            fill(&mut new.name, |c| &c.name);
            if new.first_name.is_empty() && new.last_name.is_empty() {
                // Only together, or the name would be a mixture.
                if let Some(c) = rest.iter().find(|c| c.name == new.name) {
                    (new.first_name, new.last_name) = (c.first_name.clone(), c.last_name.clone());
                }
            }
            fill(&mut new.company, |c| &c.company);
            fill(&mut new.job, |c| &c.job);
            for c in rest {
                if !c.notes.trim().is_empty() && !new.notes.contains(c.notes.trim()) {
                    new.notes = if new.notes.trim().is_empty() { c.notes.clone() } else { format!("{}\n\n{}", new.notes.trim_end(), c.notes.trim()) };
                }
                new.starred |= c.starred;
                new.birthday = new.birthday.or(c.birthday.clone());
            }
            new.photo = new.photo.or(file);
            new.edited_at = now();
            let mut values: Vec<_> = values_of(&s, new.id)?;
            let mut groups = groups_of(&s, new.id)?;
            for c in rest {
                for v in values_of(&s, c.id)? {
                    if !values.iter().any(|x| x.kind == v.kind && x.plain == v.plain) {
                        let v = ContactValueRow { contact_id: new.id, id: Id::new(), ..v };
                        tx.insert(&v)?;
                        values.push(v);
                    }
                }
                groups.extend(groups_of(&s, c.id)?);
            }
            touch_groups(&s, new.id, &groups)?;
            if new.account_id.is_none()
                && let Some(c) = rest.iter().find(|c| c.account_id.is_some())
            {
                // It is at a provider already, so the first one takes its place there.
                (new.account_id, new.source) = (c.account_id, c.source.clone());
                outbox::take_place(tx, c.id, new.id)?;
            }
            tx.edit(&new.id, |c: &mut ContactRow| *c = new.clone())?;
            for c in rest {
                forget(tx, c)?;
                tx.delete::<ContactRow>(&c.id)?;
            }
            outbox::contact_saved(tx, &new)?;
            whole(&s, new)
        })
        .await?;
    if let Some((file, kind, bytes)) = photo {
        save_file(&cx, &merged.contact, file, kind, bytes).await?;
    }
    Ok(merged)
}

// ---- What a user may change ----

// ---- What follows ----

/// It goes away here, and with this also at its provider.
pub fn forget(tx: &Tx<Engage>, c: &ContactRow) -> Result<()> {
    outbox::contact_gone(tx, c)?;
    for r in tx.all(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(c.id)))? {
        tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id))?;
    }
    Ok(())
}
/// Contacts of an account that was removed, or whose contacts were switched off. Nothing changes at the provider. What is
/// known about one there goes with it, so that nothing is missing if they are switched on again meanwhile.
pub fn clear(tx: &Tx<Engage>, account: Id<AccountRow>) -> Result<bool> {
    let known = |id| RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(id)).filter(RemoteContactRow::ACCOUNT_ID.eq(account));
    let more = some(tx, ContactRow::query().filter(ContactRow::ACCOUNT_ID.eq(account)), |tx, c| {
        outbox::drop_row(tx, outbox::CONTACT, c.id)?;
        for r in tx.all(known(c.id))? {
            tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id))?;
        }
        tx.delete::<ContactRow>(&c.id)
    })?;
    let pushes = PushRow::query().filter(PushRow::ACCOUNT_ID.eq(account)).filter(PushRow::WHAT.is_in([outbox::CONTACT, outbox::NO_CONTACT].map(String::from)));
    Ok(more
        || some(tx, pushes, |tx, p| tx.delete::<PushRow>(&(p.what, p.id)))?
        || some(tx, RemoteContactRow::query().filter(RemoteContactRow::ACCOUNT_ID.eq(account)), |tx, r| tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id)))?
        || some(tx, RemoteGroupRow::query().filter(RemoteGroupRow::ACCOUNT_ID.eq(account)), |tx, g| tx.delete::<RemoteGroupRow>(&(g.account_id, g.remote_id)))?)
}
