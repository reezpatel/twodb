use crate::{*, made_up::internet};
use twodb_sdk::Json;

#[tokio::test]
async fn a_mail_server() {
    let t = T::start().await;
    let (asha, bob, me) = (t.asha(), t.bob(), address("asha"));
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!(o.providers.iter().map(|p| &*p.id).collect::<Vec<_>>(), ["imap"], "Gmail is not set up");
    assert!(o.providers[0].presets.iter().any(|p| p.id == "yahoo") && o.accounts.is_empty() && o.preference.is_none());

    refused(asha.call(imap(&me, "wrong")).await, "engage.cannot_connect");
    refused(asha.call(imap("no address", "pw")).await, "engage.invalid");
    refused(asha.call(imap(&me, "")).await, "engage.invalid");
    refused(asha.call(AddImap { imap: MailServer { host: " ".into(), port: 993, security: Security::Tls }, ..imap(&me, "pw") }).await, "engage.invalid");
    refused(t.k.as_user("asha").call(imap(&me, "pw")).await, "scope.space_required");
    refused(asha.clone().api_key().call(imap(&me, "pw")).await, "interactive_only");
    assert!(asha.call(Start {}).await.unwrap().accounts.is_empty());

    let a = asha.call(imap(&me, "pw")).await.unwrap();
    assert_eq!((&*a.state, &*a.name, &*a.address, a.owner_id, &*a.color, &*a.notify), ("connecting", "Asha", &*me, user("asha"), "#4f63ad", "all"));
    world(&me, |w| for n in 0..7 { w.put(Place::Inbox, THEN + n, false, mail(&format!("m{n}"), "bob@else.example", &me, &format!("Mail {n}"), "", "Hi")); });
    t.work().await;
    let a = asha.call(Start {}).await.unwrap().accounts.remove(0);
    assert_eq!((&*a.state, a.problem, a.imported, a.to_import), ("ready", None, 7, 7));
    assert_eq!(asha.call(Start {}).await.unwrap().unread[0].count, 7);

    let s = asha.call(GetServers { id: a.id }).await.unwrap();
    assert_eq!((&*s.user, &*s.imap.host, s.imap.port, s.smtp.port), (&*me, "mail.example", 993, 465));
    refused(bob.call(GetServers { id: a.id }).await, "engage.not_found");

    // The same address again is the same account, here with another password.
    world(&me, |w| w.password = Some("new".into()));
    refused(asha.call(imap(&me, "pw")).await, "engage.cannot_connect");
    let again = asha.call(imap(&me.to_uppercase(), "new")).await;
    refused(again, "engage.cannot_connect"); // the user name is taken from it, and has capitals
    let again = asha.call(AddImap { user: me.clone(), ..imap(&me.to_uppercase(), "new") }).await.unwrap();
    assert_eq!((again.id, &*again.state), (a.id, "ready"));
    refused(asha.call(AddImap { account: Some(a.id), ..imap(&address("other"), "pw") }).await, "engage.invalid");
    refused(bob.call(AddImap { account: Some(a.id), user: me.clone(), ..imap(&me, "new") }).await, "engage.not_found");
    // Somebody else may have the same mailbox, as an account of their own.
    let theirs = bob.call(AddImap { user: me.clone(), ..imap(&me, "new") }).await.unwrap();
    assert_ne!(theirs.id, a.id);
    assert_eq!(asha.call(Start {}).await.unwrap().accounts.len(), 1);
}

#[tokio::test]
async fn a_certificate_of_its_own_is_remembered() {
    let t = T::start().await;
    let me = address("bridge");
    let s = MailServer { host: "bridge".into(), port: 1143, security: Security::StartTls };
    let a = t.asha().call(AddImap { imap: s.clone(), smtp: s, ..imap(&me, "pw") }).await.unwrap();
    assert_eq!(t.asha().call(GetServers { id: a.id }).await.unwrap().imap.host, "bridge");
    t.work().await;
    assert_eq!(t.asha().call(Start {}).await.unwrap().accounts[0].state, "ready");
}

pub async fn set_up(t: &T) {
    let setup = |id: &str, secret: Option<&str>| SaveGoogle { client_id: id.into(), secret: secret.map(Into::into) };
    refused(t.asha().call(setup("me", Some("secret"))).await, "forbidden");
    let admin = t.asha().super_admin();
    refused(admin.call(setup("me", None)).await, "engage.invalid");
    admin.call(setup("me", Some("secret"))).await.unwrap();
    admin.call(setup("me", None)).await.unwrap();
    let g = admin.call(GetGoogle {}).await.unwrap();
    assert_eq!((g.client_id.as_deref(), g.has_secret), (Some("me"), true));
    assert!(g.back.ends_with("/engage/connected"));
    refused(admin.call(setup("other", None)).await, "engage.invalid");
}
/// Goes to the page of Google and comes back.
async fn sign_in(t: &T, who: &Caller<'_>, account: Option<Id<AccountRow>>, address: &str) -> Result<AccountRow> {
    let b = who.call(BeginAccount { provider: "gmail".into(), account, from_app: false, calendars: None, contacts: None }).await?;
    t.k.workspace().id();
    who.call(FinishAccount { state: state_of(&b.url), code: format!("code:{address}") }).await
}
pub fn state_of(url: &str) -> String {
    url.split("state=").nth(1).unwrap().split('&').next().unwrap().into()
}
pub fn begin() -> BeginAccount {
    BeginAccount { provider: "gmail".into(), account: None, from_app: false, calendars: None, contacts: None }
}

#[tokio::test]
async fn gmail() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("g"));
    refused(asha.call(begin()).await, "engage.not_set_up");
    set_up(&t).await;
    assert_eq!(asha.call(Start {}).await.unwrap().providers[0].id, "gmail");
    refused(asha.call(BeginAccount { provider: "outlook".into(), ..begin() }).await, "engage.invalid");
    refused(t.k.as_user("asha").call(begin()).await, "scope.space_required");

    let b = asha.call(begin()).await.unwrap();
    assert!(b.url.starts_with(internet()) && !b.id.contains(&state_of(&b.url)), "{}", b.url);
    let finish = || FinishAccount { state: state_of(&b.url), code: format!("code:{me}") };
    refused(t.bob().call(finish()).await, "engage.sign_in_expired");
    refused(asha.call(FinishAccount { state: "odd".into(), ..finish() }).await, "engage.sign_in_expired");
    let native = asha.call(BeginAccount { from_app: true, ..begin() }).await.unwrap();
    assert!(native.app_url.as_deref().is_some_and(|u| u.ends_with("/engage/connected?app=1") && !u.contains("state=")), "{:?}", native.app_url);
    assert!(state_of(&native.url).len() > 20 && state_of(&native.url).chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)), "OAuth state stays opaque");
    let connected = asha.call(FinishAccount { state: state_of(&native.url), code: format!("code:{me}") }).await.unwrap();
    assert_eq!(connected.address, me);
    refused(asha.call(FinishAccount { state: state_of(&native.url), code: "wrong".into() }).await, "engage.sign_in_expired");
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("g1", "bob@else.example", &me, "Hi", "", "text")));
    let a = asha.call(finish()).await.unwrap();
    refused(asha.call(finish()).await, "engage.sign_in_expired");
    assert_eq!((&*a.provider, &*a.address, a.calendars, a.contacts), ("gmail", &*me, false, false));
    assert!(a.access_until.is_some_and(|u| u > now()));
    t.work().await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Hi:1*"]);
    // It was finished without a space, but is in the one where it was begun.
    assert_eq!(asha.call(Start {}).await.unwrap().accounts.len(), 1);
    assert_eq!(t.k.as_user("asha").in_space("home").call(Start {}).await.unwrap().accounts.len(), 0);

    // The access token ends, a new one is asked for and kept.
    world(&me, |w| w.ended = w.tokens);
    world(&me, |w| w.put(Place::Inbox, THEN + 1, false, mail("g2", "bob@else.example", &me, "Second", "", "text")));
    t.later(2 * MINUTE).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Second:1*", "Hi:1*"]);
    let used = world(&me, |w| w.tokens);
    t.later(2 * MINUTE).await;
    assert_eq!(world(&me, |w| w.tokens), used);

    // Google ended the access.
    world(&me, |w| w.revoked = true);
    t.later(2 * MINUTE).await;
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!((&*o.accounts[0].state, &o.accounts[0].problem), ("needs_sign_in", &None));
    assert_eq!(t.k.emitted::<AccountFailed>().await.len(), 1);
    let asked = world(&me, |w| std::mem::take(&mut w.calls).len());
    t.later(2 * MINUTE).await;
    t.later(2 * MINUTE).await;
    assert_eq!((t.k.emitted::<AccountFailed>().await.len(), world(&me, |w| w.calls.len())), (1, 0), "it was asked again, {asked} before");
    world(&me, |w| w.revoked = false);
    refused(sign_in(&t, &asha, Some(a.id), &address("another")).await, "engage.invalid");
    refused(t.bob().call(BeginAccount { account: Some(a.id), ..begin() }).await, "engage.not_found");
    world(&me, |w| w.put(Place::Inbox, THEN + 2, false, mail("g3", "bob@else.example", &me, "Third", "", "text")));
    let again = sign_in(&t, &asha, Some(a.id), &me).await.unwrap();
    assert_eq!((again.id, &*again.state), (a.id, "ready"));
    t.work().await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Third:1*", "Second:1*", "Hi:1*"]);

    // Too late.
    let b = asha.call(begin()).await.unwrap();
    let late = t.get("SELECT count(*) || '' FROM _kernel_kv WHERE secret = 1 AND key LIKE 'sign-in/%'").await;
    assert_eq!(late, "1");
    asha.call(RemoveAccount { id: a.id }).await.unwrap();
    assert!(world(&me, |w| w.revoked), "the access at Google ends too");
    refused(asha.call(FinishAccount { state: state_of(&b.url), code: "wrong".into() }).await, "engage.cannot_connect");
    t.asha().super_admin().call(SaveGoogle { client_id: String::new(), secret: None }).await.unwrap();
    refused(asha.call(begin()).await, "engage.not_set_up");
}

/// While a job still has the old access and renews it, the user signs in again.
#[tokio::test]
async fn signing_in_during_a_fetch() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("g"));
    set_up(&t).await;
    let a = sign_in(&t, &asha, None, &me).await.unwrap();
    t.work().await;
    let before = world(&me, |w| {
        (w.ended, w.slow) = (w.tokens, true);
        w.tokens
    });
    t.pass(2 * MINUTE).await;
    {
        let mut work = pin!(t.k.run_jobs());
        let renewed = async {
            while world(&me, |w| w.tokens) == before {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        tokio::select! {
            _ = &mut work => panic!("it was done too early"),
            _ = renewed => {}
        }
        sign_in(&t, &asha, Some(a.id), &me).await.unwrap();
        work.await;
    }
    // Only the last sign-in counts from now on.
    world(&me, |w| {
        (w.ended, w.refresh_ended, w.slow) = (w.tokens, before + 1, false);
        w.put(Place::Inbox, THEN, false, mail("n1", "bob@else.example", &me, "After", "", "x"));
    });
    t.later(2 * MINUTE).await;
    assert_eq!((asha.call(Start {}).await.unwrap().accounts[0].state.clone(), t.shown(&asha, "inbox").await), ("ready".into(), vec!["After:1*".into()]));
}

#[tokio::test]
async fn settings_of_an_account() {
    let t = T::start().await;
    let (asha, bob, me) = (t.asha(), t.bob(), address("asha"));
    let a = t.account(&asha, &me).await;
    let none = || SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars: None, contacts: None };
    let s = asha.call(SaveAccount { name: Some(" Work ".into()), signature: Some("<p>A</p>".into()), notify: Some("none".into()), ..none() }).await.unwrap();
    assert_eq!((&*s.name, &*s.color, &*s.signature, &*s.notify), ("Work", &*a.color, "<p>A</p>", "none"));
    refused(asha.call(SaveAccount { notify: Some("some".into()), ..none() }).await, "engage.invalid");
    refused(asha.call(SaveAccount { color: Some("red".into()), ..none() }).await, "engage.invalid");
    refused(asha.call(SaveAccount { name: Some(" ".into()), ..none() }).await, "engage.invalid");
    refused(bob.call(none()).await, "engage.not_found");
    let i = IdentityRow { account_id: a.id, id: Id::new(), address: "other@me.example".into(), name: "Other".into(), signature: None };
    asha.call(SaveIdentity { identity: i.clone() }).await.unwrap();
    asha.call(SaveIdentity { identity: IdentityRow { name: "New".into(), ..i.clone() } }).await.unwrap();
    refused(asha.call(SaveIdentity { identity: IdentityRow { address: "x".into(), ..i.clone() } }).await, "engage.invalid");
    refused(bob.call(SaveIdentity { identity: i.clone() }).await, "engage.not_found");
    refused(bob.call(DeleteIdentity { account: a.id, id: i.id }).await, "engage.not_found");
    assert_eq!(asha.call(Start {}).await.unwrap().identities[0].name, "New");
    asha.call(DeleteIdentity { account: a.id, id: i.id }).await.unwrap();
    assert!(asha.call(Start {}).await.unwrap().identities.is_empty());

    let p = PreferenceRow {
        id: Id::new(), owner_id: user("bob"), time_zone: "Europe/Berlin".into(), week_starts: "monday".into(), undo_seconds: 20, default_account: Some(a.id), default_calendar: None,
        swipe_left: "archive".into(), swipe_right: "trash".into(),
    };
    asha.call(SavePreference { preference: p.clone() }).await.unwrap();
    asha.call(SavePreference { preference: PreferenceRow { undo_seconds: 30, ..p.clone() } }).await.unwrap();
    let saved = asha.call(Start {}).await.unwrap().preference.unwrap();
    assert_eq!((saved.owner_id, saved.undo_seconds), (user("asha"), 30));
    refused(asha.call(SavePreference { preference: PreferenceRow { time_zone: "Nowhere".into(), ..p.clone() } }).await, "engage.invalid");
    refused(asha.call(SavePreference { preference: PreferenceRow { undo_seconds: 601, ..p.clone() } }).await, "engage.invalid");
    refused(bob.call(SavePreference { preference: p }).await, "engage.invalid"); // the account is not theirs
}

/// How many rows are left in all tables of the plugin, but without those that say how a user wants it.
async fn left(t: &T) -> Vec<String> {
    let mut all = vec![];
    for table in t.list("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'engage\\_\\_%' ESCAPE '\\' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%search%' AND name NOT LIKE '%crsql%'").await {
        let n = t.count(&table).await;
        if n > 0 {
            all.push(format!("{table} {n}"));
        }
    }
    all
}
async fn full_account(t: &T, who: &Caller<'_>, me: &str) -> AccountRow {
    world(me, |w| {
        w.put(Place::Inbox, THEN, false, with_file("f1", me, "a.pdf", b"content"));
        w.put(Place::Trash, THEN + 1, false, mail("f2", "bob@else.example", me, "Old", "", "x"));
        w.keeps_copies = true;
    });
    let a = t.account(who, me).await;
    let d = t.thread(who, "A file").await;
    who.call(OpenAttachment { message: d.messages[0].id, id: d.attachments[1].id, image: None }).await.unwrap();
    let i = IdentityRow { account_id: a.id, id: Id::new(), address: address("i"), name: String::new(), signature: None };
    who.call(SaveIdentity { identity: i }).await.unwrap();
    let new = DraftRow { about: Some(d.messages[0].id), kind: "reply".into(), ..draft(a.id, "bob@else.example", "Re: A file") };
    who.call(SaveDraft { draft: new.clone(), read_at: None }).await.unwrap();
    who.call(SendDraft { id: new.id, at: Some(0) }).await.unwrap();
    who.call(SaveDraft { draft: draft(a.id, "x@y.example", "Unsent"), read_at: None }).await.unwrap();
    t.work().await;
    a
}

#[tokio::test]
async fn nothing_is_left_of_a_removed_account() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = full_account(&t, &asha, &me).await;
    assert!(t.k.files().keys().len() >= 3, "{:?}", t.k.files().keys());
    assert_eq!(t.count("_kernel_kv WHERE secret = 1").await, 1);
    refused(t.bob().call(RemoveAccount { id: a.id }).await, "engage.not_found");
    asha.call(RemoveAccount { id: a.id }).await.unwrap();
    // At once, not only when it is cleared.
    assert_eq!(t.count("_kernel_kv WHERE secret = 1").await, 0);
    refused(asha.call(GetServers { id: a.id }).await, "engage.not_found");
    refused(asha.call(RemoveAccount { id: a.id }).await, "engage.not_found");
    assert!(t.threads(&asha, "all").await.is_empty());
    t.work().await;
    assert_eq!(left(&t).await, Vec::<String>::new());
    assert_eq!(t.count("_kernel_file WHERE deleted IS NULL").await, 0);
    // It can come back, with all of its mail. It was answered, so it was read.
    t.account(&asha, &me).await;
    assert_eq!(t.shown(&asha, "all").await, ["A file:2"]);
}

#[tokio::test]
async fn nothing_is_left_of_a_deleted_space() {
    let t = T::start().await;
    let (me, other) = (address("asha"), address("home"));
    full_account(&t, &t.asha(), &me).await;
    let home = t.k.as_user("asha").in_space("home");
    world(&other, |w| w.put(Place::Inbox, THEN, false, mail("h1", "bob@else.example", &other, "Home", "", "x")));
    t.account(&home, &other).await;
    let owner = t.k.workspace().members().await.unwrap()[0].user;
    t.k.workspace().delete_space(owner, t.k.space("work").await).await.unwrap();
    t.work().await;
    t.later(2 * MINUTE).await;
    assert_eq!(t.list("SELECT address FROM engage__account").await, [other]);
    assert_eq!((t.count("_kernel_kv WHERE secret = 1").await, t.count("engage__draft").await, t.count("engage__fetched").await, t.count("engage__message").await), (1, 0, 1, 1));
    assert_eq!(t.shown(&home, "inbox").await, ["Home:1*"]);
}

/// Nothing puts an account into two spaces today. If something does, deleting one of them must not cost the mail.
#[tokio::test]
async fn an_account_in_two_spaces_survives() {
    let t = T::start().await;
    let me = address("asha");
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("a1", "bob@else.example", &me, "Kept", "", "x")));
    t.account(&t.asha(), &me).await;
    let home = t.k.space("home").await;
    t.sql(&format!("INSERT INTO engage__account__space(item, space) SELECT id, '{home}' FROM engage__account")).await;
    let owner = t.k.workspace().members().await.unwrap()[0].user;
    t.k.workspace().delete_space(owner, t.k.space("work").await).await.unwrap();
    t.work().await;
    assert_eq!((t.shown(&t.k.as_user("asha").in_space("home"), "inbox").await, t.count("_kernel_kv WHERE secret = 1").await), (vec!["Kept:1*".into()], 1));
}

/// Every method that takes an id, with the ids of somebody else.
#[tokio::test]
async fn nobody_sees_the_mail_of_others() {
    let t = T::start().await;
    let (asha, bob, me) = (t.asha(), t.bob(), address("asha"));
    let a = full_account(&t, &asha, &me).await;
    let theirs = address("bob");
    let b = t.account(&bob, &theirs).await;
    let d = t.thread(&asha, "A file").await;
    let (thread, m, file) = (d.info.thread.id, d.messages[0].id, d.attachments[0].id);
    let label = LabelRow { id: Id::new(), owner_id: user("asha"), name: "Mine".into(), color: "#112233".into(), inside: None, position: 1.0 };
    asha.call(SaveLabel { label: label.clone() }).await.unwrap();
    let rule = RuleRow { id: Id::new(), owner_id: user("asha"), account_id: None, name: "R".into(), conditions: Json(vec![Condition { field: Field::Text, has: "x".into() }]), actions: Json(vec![Action::Star]), active: true, position: 1.0 };
    asha.call(SaveRule { rule: rule.clone() }).await.unwrap();
    let mine = asha.call(ListDrafts {}).await.unwrap().remove(0).draft;

    let o = bob.call(Start {}).await.unwrap();
    assert_eq!((o.accounts.len(), o.labels.len(), o.identities.len(), o.unread.len()), (1, 0, 0, 1));
    for view in ["inbox", "all", "sent", "trash", "spam", "starred", "snoozed", "archive"] {
        assert!(t.threads(&bob, view).await.is_empty());
        assert!(bob.call(ListThreads { accounts: vec![a.id], ..list(view) }).await.unwrap().threads.is_empty());
    }
    assert!(bob.call(ListThreads { label: Some(label.id), ..list("all") }).await.unwrap().threads.is_empty());
    assert!(bob.call(ListDrafts {}).await.unwrap().is_empty() && bob.call(ListRules {}).await.unwrap().is_empty());
    for text in ["file", "from:bob", "has:file", "in:all", "label:mine"] {
        assert!(bob.call(Search { text: text.into(), kinds: vec!["mail".into()], after: None, count: 9 }).await.unwrap().threads.is_empty(), "{text}");
    }
    assert!(bob.call(SuggestPeople { text: "bo".into() }).await.unwrap().is_empty());
    let gone = "engage.not_found";
    refused(bob.call(GetThread { id: thread, older_texts: true }).await, gone);
    refused(bob.call(ChangeThreads { place: Some("trash".into()), ..change(thread) }).await, gone);
    refused(bob.call(TrashMessage { id: m, back: false }).await, gone);
    refused(bob.call(OpenOriginal { id: m }).await, gone);
    refused(bob.call(LoadImage { message: m, url: "http://pictures.example/a.png?x=1&y=2".into() }).await, gone);
    refused(bob.call(Unsubscribe { id: m }).await, gone);
    refused(bob.call(OpenAttachment { message: m, id: file, image: None }).await, gone);
    refused(bob.call(SendDraft { id: mine.id, at: None }).await, gone);
    refused(bob.call(UndoSend { id: mine.id }).await, gone);
    refused(bob.call(DeleteDraft { id: mine.id }).await, gone);
    refused(bob.call(DeleteLabel { id: label.id }).await, gone);
    refused(bob.call(DeleteRule { id: rule.id }).await, gone);
    refused(bob.call(RunRule { id: rule.id }).await, gone);
    refused(bob.call(RefreshAccounts { account: Some(a.id) }).await, gone);
    // Drafts that point to something of others.
    let new = |f: fn(DraftRow) -> DraftRow| SaveDraft { draft: f(DraftRow { owner_id: user("bob"), ..draft(b.id, "x@y.example", "Hm") }), read_at: None };
    refused(bob.call(SaveDraft { draft: DraftRow { account_id: a.id, ..new(|d| d).draft }, read_at: None }).await, "engage.invalid");
    refused(bob.call(SaveDraft { draft: mine.clone(), read_at: Some(mine.edited_at) }).await, gone);
    let d = bob.call(new(|d| d)).await.unwrap();
    let f = |copy| DraftFileRow { draft_id: d.id, id: Id::new(), name: "x".into(), kind: "a/b".into(), size: 1, content_id: None, file: None, copy_of: copy };
    refused(bob.call(Attach { file: f(Some(file)), remove: false }).await, gone);
    refused(bob.call(Attach { file: DraftFileRow { draft_id: mine.id, ..f(None) }, remove: false }).await, gone);
    let to_send = |answers| SendMail { id: Id::new(), account: b.id, recipients: vec![person("x@y.example")], cc: vec![], bcc: vec![], subject: "S".into(), text: Some("t".into()), html: None, answers, files: vec![] };
    refused(bob.call(to_send(Some(m))).await, gone);
    refused(bob.call(SendMail { account: a.id, ..to_send(None) }).await, "engage.invalid");
    // A reply to a mail of others says nothing about it.
    bob.call(SaveDraft { draft: DraftRow { about: Some(m), kind: "reply".into(), ..new(|d| d).draft }, read_at: None }).await.unwrap();
    bob.call(SaveLabel { label: LabelRow { id: Id::new(), name: "Theirs".into(), ..label } }).await.unwrap();
    assert_eq!(asha.call(Start {}).await.unwrap().labels.len(), 1);
    // The owner of the workspace has no way in either.
    refused(t.k.as_owner().call(GetThread { id: thread, older_texts: true }).await, gone);

    // An app has only its own rows.
    let (mut phone, mut other) = (t.k.device::<engage_api::Contract>("asha").await, t.k.device::<engage_api::Contract>("bob").await);
    phone.sync().await;
    other.sync().await;
    assert_eq!((phone.all::<MessageRow>().len(), phone.all::<MessageBodyRow>().len(), phone.all::<AttachmentRow>().len()), (3, 3, 2));
    assert_eq!((other.all::<MessageRow>().len(), other.all::<ThreadRow>().len(), other.all::<AttachmentRow>().len(), other.all::<AccountRow>().len()), (0, 0, 0, 1));
}
