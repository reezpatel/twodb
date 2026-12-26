//! Keys for other services. The secret is in the encrypted store, and no method gives it out.
use crate::{Cx, Kinetic, Tx, error, missing, tables::*};
use kinetic_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.method(async |cx: Cx, _: ListCredentials| {
        cx.db().tx(|tx| tx.all(CredentialRow::query().order(CredentialRow::NAME.asc()))?.into_iter().map(|c| info(tx, c)).collect()).await
    });
    r.method(save);
    r.method(async |cx: Cx, q: DeleteCredential| {
        cx.db()
            .tx(move |tx| {
                tx.encrypted_kv().delete(&key(q.id))?;
                tx.delete::<CredentialRow>(&q.id).map_err(|_| missing())
            })
            .await
    });
}
fn key(id: Id<Credential>) -> String {
    format!("credential/{id}")
}
fn info(tx: &Tx, c: CredentialRow) -> Result<CredentialInfo> {
    let id = c.id.to_string();
    let uses = |g: &Graph, r: &Rules| serde_json::to_string(&(g, r)).is_ok_and(|t| t.contains(&id));
    let mut used_by = vec![];
    for w in tx.all(WorkflowRow::query().all_spaces().filter(WorkflowRow::DELETED.eq(false)))? {
        let published = match w.version_id {
            Some(v) => tx.get::<VersionRow>(&v)?.is_some_and(|v| uses(&v.graph.0, &v.rules.0)),
            None => false,
        };
        if published || uses(&w.graph.0, &w.rules.0) {
            used_by.push(w.id);
        }
    }
    Ok(CredentialInfo { id: c.id, name: c.name, how: c.how.0.unwrap_or(How::Plain), hosts: c.hosts.0, used_by, by: c.saved_by, at: c.saved_at })
}
/// For steps and signatures.
pub async fn secret(cx: &Cx, id: Id<Credential>) -> Result<Option<(CredentialRow, String)>> {
    cx.db().tx(move |tx| secret_in(tx, id)).await
}
pub fn secret_in(tx: &Tx, id: Id<Credential>) -> Result<Option<(CredentialRow, String)>> {
    let Some(row) = tx.get::<CredentialRow>(&id)? else { return Ok(None) };
    Ok(tx.encrypted_kv().get::<String>(&key(id))?.map(|s| (row, s.into_revealed())))
}

async fn save(cx: Cx, q: SaveCredential) -> Result<CredentialInfo> {
    let user = cx.user()?;
    let wrong = |why: &'static str| Err(error("kinetic.wrong", why));
    let name = q.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 100 {
        return wrong("Give it a name of up to 100 characters.");
    }
    let hosts: Vec<String> = q.hosts.iter().map(|h| h.trim().to_ascii_lowercase()).filter(|h| !h.is_empty()).collect();
    if hosts.iter().any(|h| h.contains(['/', '*', '@', ' ']) || h.len() > 253) {
        return wrong("A host is only a name, such as api.github.com.");
    }
    if hosts.is_empty() && q.how != How::Plain {
        return wrong("Name the hosts that may get it, e.g. api.github.com.");
    }
    match &q.how {
        How::Header { name } if reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_err() => return wrong("This is no name of a header."),
        How::Basic { user } if user.contains(':') => return wrong("A user name cannot have a colon."),
        _ => {}
    }
    let secret = q.secret.filter(|s| !s.is_empty());
    if secret.as_ref().is_some_and(|s| s.len() > 20_000) {
        return wrong("This secret is too long.");
    }
    cx.db()
        .tx(move |tx| {
            let old = tx.get::<CredentialRow>(&q.id)?;
            let same = old.as_ref().is_some_and(|o| o.hosts.0 == hosts && o.how.0.as_ref() == Some(&q.how));
            if secret.is_none() && !same {
                return Err(error("kinetic.secret_needed", "Enter the secret again. Otherwise it could be sent to somebody else."));
            }
            let row = CredentialRow { id: q.id, name, how: Json(Some(q.how)), hosts: Json(hosts), saved_by: user, saved_at: tx.now() };
            match old {
                Some(_) => drop(tx.edit(&q.id, |r: &mut CredentialRow| *r = row.clone())?),
                None => tx.insert(&row)?,
            }
            if let Some(s) = secret {
                tx.encrypted_kv().set(&key(q.id), &s)?;
            }
            info(tx, row)
        })
        .await
}
