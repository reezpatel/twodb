//! Accounts: signing in, settings, removing. And what the menus need.
use crate::{Cx, DAY, Engage, MINUTE, calendar, contacts, error, failed, fetch::NEEDS_PERMISSION, google_calendar, google_contacts, invalid, is_address, my_account, needs_permission, not_found, now, ours, plain, providers::{self, GoogleKeys, Keys, Way, google_keys, google_setup, own_google_keys, place, read_keys}, sms, tables::CursorRow, threads, told};
use engage_api::{Security, *};
use engage_core::provider::{ProviderError, google::{Scope, Started}, imap::{self, CheckFailed, ImapAccount, Server}};
use serde::{Deserialize, Serialize};
use twodb_sdk::prelude::*;

/// How long the page at Google may take.
const SIGN_IN: i64 = 15 * MINUTE;
const COLORS: [&str; 6] = ["#4f63ad", "#b4791f", "#3f8a5c", "#c4603a", "#7d56b5", "#2d8a94"];

pub fn register(r: &mut Registrar<Engage>) {
    r.method(start);
    r.method(begin);
    r.method(finish);
    r.method(add_imap);
    r.method(servers);
    r.method(save);
    r.method(refresh);
    r.method(remove);
    r.method(save_identity);
    r.method(delete_identity);
    r.method(google);
    r.method(save_google);
}

async fn start(cx: Cx, _: Start) -> Result<Overview> {
    let mut providers = vec![];
    if google_keys(&cx).await?.is_some() {
        providers.push(ProviderInfo { id: "gmail".into(), label: "Gmail".into(), ready: true, presets: vec![] });
    }
    let presets = imap::presets().into_iter().map(|p| ImapPreset { id: p.id.into(), label: p.label.into(), imap: shown(&p.imap), smtp: shown(&p.smtp), hint: p.hint.into() });
    providers.push(ProviderInfo { id: "imap".into(), label: "Mail server".into(), ready: true, presets: presets.collect() });
    cx.db()
        .tx(move |tx| {
            let accounts = tx.all(AccountRow::query().order(AccountRow::CREATED_AT.asc()))?;
            let mut identities = vec![];
            for a in &accounts {
                identities.extend(tx.all(IdentityRow::query().filter(IdentityRow::ACCOUNT_ID.eq(a.id)))?);
            }
            let mut unread = threads::unread(tx, &accounts)?;
            let (calendars, calendar_views) = calendar::all(tx)?;
            let (lines, more) = sms::lines(tx)?;
            unread.extend(more);
            Ok(Overview {
                identities,
                labels: tx.all(LabelRow::query().order(LabelRow::POSITION.asc()))?,
                calendars,
                calendar_views,
                lines,
                groups: contacts::groups(tx)?,
                preference: tx.get(&crate::order::preference_id(tx.user()?))?,
                unread,
                providers,
                accounts,
            })
        })
        .await
}

// ---- Google ----

/// Until the user is back from Google.
#[derive(Serialize, Deserialize)]
struct Waiting {
    user: UserId,
    space: SpaceId,
    account: Option<Id<AccountRow>>,
    started: Started,
    at: i64,
}
fn waiting_place(state: &str) -> String {
    // The state itself should not be readable in the database.
    format!("sign-in/{}", Id::<Waiting>::derived("engage.sign_in", state))
}
fn in_time(began: i64, now: i64) -> bool {
    now - began < SIGN_IN
}
pub fn one_space(cx: &Cx) -> Result<SpaceId> {
    cx.scope().spaces.first().copied().ok_or_else(|| error("scope.space_required", "Select a space first."))
}

async fn begin(cx: Cx, r: BeginAccount) -> Result<Begun> {
    let (user, space) = (cx.user()?, one_space(&cx)?);
    if r.provider != "gmail" {
        return Err(invalid("Only Gmail is signed in to this way."));
    }
    let (setup, _) = google_setup(&cx).await?;
    let old = match r.account {
        Some(id) => Some(cx.db().get(id).await?.filter(|a: &AccountRow| a.provider == "gmail" && a.state != "removing").ok_or_else(not_found)?),
        None => None,
    };
    let mut scopes = vec![Scope::Mail];
    scopes.extend(r.calendars.unwrap_or(old.as_ref().is_none_or(|a| a.calendars)).then_some(Scope::Calendars));
    scopes.extend(r.contacts.unwrap_or(old.as_ref().is_some_and(|a| a.contacts)).then_some(Scope::Contacts));
    let started = setup.start(&scopes, old.as_ref().map(|a| &*a.address)).map_err(told)?;
    let (place, url) = (waiting_place(&started.state), started.url.clone());
    let id = place.clone();
    cx.db()
        .tx(move |tx| {
            let kv = tx.encrypted_kv();
            for key in kv.list("sign-in/")? {
                if kv.get::<Waiting>(&key)?.is_none_or(|w| !in_time(w.reveal().at, now())) {
                    kv.delete(&key)?;
                }
            }
            kv.set(&place, &Waiting { user, space, account: r.account, started, at: now() })
        })
        .await?;
    Ok(Begun { id, url })
}

async fn finish(cx: Cx, r: FinishAccount) -> Result<AccountRow> {
    let (user, place) = (cx.user()?, waiting_place(&r.state));
    // Taken away at once, so that it works only once.
    let found = cx
        .db()
        .tx(move |tx| {
            let kv = tx.encrypted_kv();
            let found = kv.get::<Waiting>(&place)?.map(Secret::into_revealed).filter(|w| w.user == user);
            if found.is_some() {
                kv.delete(&place)?;
            }
            Ok::<_, Error>(found)
        })
        .await?;
    let w = found.filter(|w| in_time(w.at, now())).ok_or_else(|| error("engage.sign_in_expired", "This sign-in took too long, or somebody else began it. Start again."))?;
    let (setup, _) = google_setup(&cx).await?;
    let grant = setup.finish(&cx.http(), &w.started, &r.state, &r.code).await.map_err(told)?;
    let part = |s| match (w.started.scopes.contains(&s), grant.scopes.contains(&s)) {
        (false, _) => Part::Off,
        (true, true) => Part::On,
        (true, false) => Part::Refused,
    };
    let (calendars, contacts) = (part(Scope::Calendars), part(Scope::Contacts));
    let until = grant.tokens.ends.unwrap_or(now() + 7 * DAY);
    let new = New { provider: "gmail", address: grant.address.clone(), name: grant.address.clone(), access_until: Some(until), google: Some((calendars, contacts)) };
    connect(&cx, w.account, w.space, new, Way::Google { tokens: grant.tokens, scopes: grant.scopes }).await
}

async fn google(cx: Cx, _: GetGoogle) -> Result<GoogleSetup> {
    let keys = own_google_keys(&cx).await?;
    let server_client = providers::server_google_keys().map(|k| k.client_id);
    Ok(GoogleSetup { server_client, has_secret: keys.as_ref().is_some_and(|k| !k.secret.is_empty()), client_id: keys.map(|k| k.client_id), back: providers::back() })
}
async fn save_google(cx: Cx, r: SaveGoogle) -> Result<()> {
    let old = own_google_keys(&cx).await?;
    let client_id = r.client_id.trim().to_string();
    let given = r.secret.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if client_id.is_empty() {
        cx.server_encrypted_kv().delete("google").await?;
        return Ok(());
    }
    if client_id.len() > 500 || client_id.contains(|c: char| c.is_whitespace() || c.is_control()) {
        return Err(invalid("The client id is wrong."));
    }
    let same = old.filter(|o| o.client_id == client_id).map(|o| o.secret);
    let secret = given.or(same).ok_or_else(|| invalid("Enter the secret that belongs to this client id."))?;
    cx.server_encrypted_kv().set("google", &GoogleKeys { client_id, secret, version: Id::new() }).await
}

// ---- IMAP ----

fn shown(s: &Server) -> MailServer {
    let security = match s.security {
        imap::Security::Tls => Security::Tls,
        imap::Security::StartTls => Security::StartTls,
    };
    MailServer { host: s.host.clone(), port: s.port, security }
}
fn read_server(s: &MailServer) -> Result<Server> {
    let host = s.host.trim();
    if host.is_empty() || host.len() > 253 || s.port == 0 {
        return Err(invalid("Enter the address and the port of the mail server."));
    }
    let security = match s.security {
        Security::Tls => imap::Security::Tls,
        Security::StartTls => imap::Security::StartTls,
    };
    Ok(Server::new(host, s.port, security))
}

async fn add_imap(cx: Cx, r: AddImap) -> Result<AccountRow> {
    let space = one_space(&cx)?;
    let address = r.address.trim().to_string();
    if !is_address(&address) {
        return Err(invalid("This is not a mail address."));
    }
    if r.password.is_empty() || r.password.len() > 1000 || r.user.len() > 500 {
        return Err(invalid("The password is missing."));
    }
    if let Some(id) = r.account {
        let old = cx.db().get(id).await?.filter(|a: &AccountRow| a.provider == "imap" && a.state != "removing").ok_or_else(not_found)?;
        if plain(&old.address) != plain(&address) {
            return Err(invalid("The address of an account cannot change. Add the other one as a new account."));
        }
    }
    let user = Some(r.user.trim()).filter(|u| !u.is_empty()).unwrap_or(&address).to_string();
    let mut account = ImapAccount { imap: read_server(&r.imap)?, smtp: read_server(&r.smtp)?, user, password: r.password };
    // Only hosts that the admin of this server has allowed can have a certificate of their own, such as Proton
    // Bridge. The one they show now is remembered, and no other is accepted later.
    let mut tries = 0;
    while let Err(e) = providers::providers().check(cx.connect(), account.clone()).await {
        tries += 1;
        let CheckFailed { server, fingerprint, code, message } = e;
        let s = if server == "imap" { &mut account.imap } else { &mut account.smtp };
        match fingerprint {
            Some(f) if code == "certificate.unknown" && s.fingerprint.is_none() && tries < 3 => s.fingerprint = Some(f),
            _ => return Err(error("engage.cannot_connect", message)),
        }
    }
    let name = Some(r.name.trim()).filter(|n| !n.is_empty()).unwrap_or(&address).chars().take(200).collect();
    connect(&cx, r.account, space, New { provider: "imap", address, name, access_until: None, google: None }, Way::Imap(account)).await
}

async fn servers(cx: Cx, r: GetServers) -> Result<ImapServers> {
    cx.db().get::<AccountRow>(r.id).await?.ok_or_else(not_found)?;
    match cx.encrypted_kv().get::<Keys>(&place(r.id)).await?.map(|k| k.into_revealed().way) {
        Some(Way::Imap(a)) => Ok(ImapServers { user: a.user.clone(), imap: shown(&a.imap), smtp: shown(&a.smtp) }),
        _ => Err(not_found()),
    }
}

// ---- Both ----

struct New {
    provider: &'static str,
    address: String,
    name: String,
    access_until: Option<i64>,
    /// Calendars and contacts.
    google: Option<(Part, Part)>,
}
#[derive(Clone, Copy)]
enum Part {
    /// It was not asked for.
    Off,
    On,
    /// The user did not tick its box.
    Refused,
}
impl Part {
    fn set(self, on: &mut bool, problem: &mut Option<String>) {
        // An account that has it already goes on with what is here, and says what is missing.
        *problem = (*on && matches!(self, Part::Refused)).then(|| NEEDS_PERMISSION.into());
        *on = matches!(self, Part::On) || (*on && matches!(self, Part::Refused));
    }
}
/// Saves how to sign in, for a new account, for the one with this id, or for the one that has this address already.
async fn connect(cx: &Cx, account: Option<Id<AccountRow>>, space: SpaceId, new: New, way: Way) -> Result<AccountRow> {
    let user = cx.user()?;
    let row = cx
        .db()
        .unfiltered("an account was signed in to")
        .tx(move |tx| {
            let all = tx.all(AccountRow::query().filter(AccountRow::OWNER_ID.eq(user)).order(AccountRow::CREATED_AT.asc()))?;
            let same = |a: &&AccountRow| a.provider == new.provider && plain(&a.address) == plain(&new.address) && a.state != "removing";
            let old = match account {
                Some(id) => {
                    let a = my_account(tx, user, id)?;
                    if !same(&&a) {
                        return Err(invalid("This is another address than the one of the account. Choose the same one at Google, or add a new account."));
                    }
                    Some(a.id)
                }
                None => all.iter().find(same).map(|a| a.id),
            };
            let id = match old {
                Some(id) => id,
                None => {
                    let used = |c: &&&str| all.iter().any(|a| a.color == **c);
                    let color = COLORS.iter().find(|c| !used(c)).unwrap_or(&COLORS[all.len() % COLORS.len()]);
                    let a = AccountRow {
                        id: Id::new(), owner_id: user, provider: new.provider.into(), address: new.address, name: new.name, color: (*color).into(), signature: String::new(),
                        calendars: false, contacts: false, notify: "all".into(), state: "connecting".into(), problem: None, calendars_problem: None, contacts_problem: None, access_until: None, imported: 0, to_import: 0,
                        created_at: now(),
                    };
                    tx.insert_in(&a, &[space])?;
                    a.id
                }
            };
            tx.encrypted_kv().set(&place(id), &Keys::new(way))?;
            for c in tx.all(CursorRow::query().filter(CursorRow::ACCOUNT_ID.eq(id)))? {
                tx.edit(&(id, c.what), |c: &mut CursorRow| (c.failures, c.next_at) = (0, 0))?;
            }
            let state = crate::fetch::usual_state(tx, id)?;
            let before: AccountRow = tx.get(&id)?.ok_or_else(not_found)?;
            let row = tx.edit(&id, |a: &mut AccountRow| {
                (a.state, a.problem, a.access_until) = (state, None, new.access_until);
                if let Some((calendars, contacts)) = new.google {
                    calendars.set(&mut a.calendars, &mut a.calendars_problem);
                    contacts.set(&mut a.contacts, &mut a.contacts_problem);
                }
            })?;
            follow(tx, &before, &row)?;
            tx.enqueue(crate::fetch::job(id))?;
            Ok(row)
        })
        .await?;
    providers::forget(cx, row.id);
    cx.restart_worker("watch");
    Ok(row)
}

async fn save(cx: Cx, r: SaveAccount) -> Result<AccountRow> {
    let change = move |a: &mut AccountRow| {
        a.name = r.name.unwrap_or(std::mem::take(&mut a.name)).trim().into();
        a.color = r.color.unwrap_or(std::mem::take(&mut a.color));
        a.signature = r.signature.unwrap_or(std::mem::take(&mut a.signature));
        a.notify = r.notify.unwrap_or(std::mem::take(&mut a.notify));
        a.calendars = r.calendars.unwrap_or(a.calendars);
        a.contacts = r.contacts.unwrap_or(a.contacts);
    };
    cx.db().edit(r.id, change).await.map_err(ours)
}

/// Whether this part of an account can be switched on.
pub fn may(tx: &Tx<Engage>, a: &AccountRow, scope: Scope) -> Result<()> {
    match read_keys(tx, a.id)?.map(|k| k.way) {
        Some(Way::Google { scopes, .. }) if scopes.contains(&scope) => Ok(()),
        Some(Way::Google { .. }) => Err(needs_permission()),
        _ if a.provider == "gmail" => Err(needs_permission()),
        _ => Err(invalid("Calendars and contacts are there only for Google.")),
    }
}
/// With all rows, after a change by the user.
pub fn changed(tx: &Tx<Engage>, c: &Change<AccountRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (Some(old), Some(new)) => {
            if (new.calendars && !old.calendars && new.calendars_problem.is_some()) || (new.contacts && !old.contacts && new.contacts_problem.is_some()) {
                tx.edit(&new.id, |a: &mut AccountRow| {
                    a.calendars_problem = a.calendars_problem.take().filter(|_| old.calendars);
                    a.contacts_problem = a.contacts_problem.take().filter(|_| old.contacts);
                })?;
            }
            follow(tx, old, new)
        }
        _ => Ok(()),
    }
}
/// Reads what was switched on, and takes away what was switched off.
fn follow(tx: &Tx<Engage>, old: &AccountRow, new: &AccountRow) -> Result<()> {
    if new.calendars && new.calendars_problem.is_none() {
        tx.enqueue(google_calendar::job(new.id))?;
    } else if old.calendars && !new.calendars {
        calendar::remove_all_of(tx, new.id)?;
    }
    if new.contacts && new.contacts_problem.is_none() {
        tx.enqueue(google_contacts::job(new.id))?;
    } else if old.contacts && !new.contacts {
        if crate::fetch::cursor(tx, new.id, "contacts")?.is_some() {
            crate::fetch::change(tx, new.id, "contacts", |c| c.cursor = None)?;
        }
        tx.enqueue(crate::upkeep::clear_job("contacts", new.id))?;
    }
    Ok(())
}

async fn refresh(cx: Cx, r: RefreshAccounts) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let all = match r.account {
                Some(id) => vec![tx.get(&id)?.ok_or_else(not_found)?],
                None => tx.all(AccountRow::query())?,
            };
            for a in all.into_iter().filter(|a: &AccountRow| !["needs_sign_in", "removing"].contains(&&*a.state)) {
                let last: Option<CursorRow> = tx.get(&(a.id, "mail".into()))?;
                if last.is_none_or(|c| (now() - c.checked_at).abs() > 10_000) {
                    tx.enqueue(crate::fetch::job(a.id))?;
                }
                let long_ago = |what: &str| Ok::<_, Error>(crate::fetch::cursor(tx, a.id, what)?.is_none_or(|c| (now() - c.checked_at).abs() > 10_000));
                if a.calendars && a.calendars_problem.as_deref() != Some(NEEDS_PERMISSION) && long_ago("calendars")? {
                    tx.enqueue(google_calendar::job(a.id))?;
                }
                if a.contacts && a.contacts_problem.as_deref() != Some(NEEDS_PERMISSION) && long_ago("contacts")? {
                    tx.enqueue(google_contacts::job(a.id))?;
                }
            }
            Ok(())
        })
        .await
}

async fn remove(cx: Cx, r: RemoveAccount) -> Result<()> {
    let user = cx.user()?;
    let keys = cx
        .db()
        .unfiltered("an account is removed")
        .tx(move |tx| {
            my_account(tx, user, r.id)?;
            tx.edit(&r.id, |a: &mut AccountRow| (a.state, a.problem) = ("removing".into(), None))?;
            let keys = read_keys(tx, r.id)?;
            tx.encrypted_kv().delete(&place(r.id))?;
            tx.enqueue(crate::upkeep::clear_job("account", r.id))?;
            Ok::<_, Error>(keys)
        })
        .await?;
    providers::forget(&cx, r.id);
    cx.restart_worker("watch");
    // The access at Google should end too. If that does not work, the user can end it there.
    if let Some(Keys { way: Way::Google { tokens, .. }, .. }) = keys
        && let Ok((setup, _)) = google_setup(&cx).await
        && let Err(e) = setup.revoke(&cx.http(), &tokens).await
    {
        warn!(account = %r.id, "the access at Google could not be ended: {}", e.code());
    }
    Ok(())
}

async fn save_identity(cx: Cx, r: SaveIdentity) -> Result<()> {
    let mut new = r.identity;
    (new.address, new.name) = (new.address.trim().into(), new.name.trim().into());
    cx.db()
        .tx(move |tx| {
            tx.get(&new.account_id)?.filter(|a: &AccountRow| a.state != "removing").ok_or_else(not_found)?;
            match tx.get::<IdentityRow>(&(new.account_id, new.id))? {
                Some(_) => tx.edit(&(new.account_id, new.id), |i: &mut IdentityRow| *i = new.clone()).map(drop),
                None => tx.insert(&new),
            }
        })
        .await
}
async fn delete_identity(cx: Cx, r: DeleteIdentity) -> Result<()> {
    cx.db().delete::<IdentityRow>((r.account, r.id)).await.map_err(ours)
}

/// Runs `f` with the connection to an account, notes when the user has to sign in again, and saves new tokens.
pub async fn with<T>(cx: &Cx, id: Id<AccountRow>, f: impl AsyncFnOnce(&providers::Live) -> Result<T, ProviderError>) -> Result<T, ProviderError> {
    let live = providers::live(cx, id).await?;
    let done = f(&live).await;
    // Also after an error, as the token may have been renewed before.
    live.save_tokens(cx, id).await.map_err(failed)?;
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sign_in_ends() {
        assert!(in_time(0, 14 * MINUTE) && !in_time(0, 15 * MINUTE));
    }
}
