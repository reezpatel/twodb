use std::{path::Path, time::Duration};
use tempfile::TempDir;
use twodb_contract::{Id, Result, UserId, WorkspaceId};
use twodb_identity::*;
use twodb_workspace::{Keys, Tables, Workspaces};

const DAY: Duration = Duration::from_secs(24 * 3600);
const MIN: Duration = Duration::from_secs(60);

async fn open(folder: &Path, rule: &str) -> Identity {
    Identity::open(Workspaces::open(folder, Tables::default(), Keys::default()).unwrap(), rule.parse().unwrap()).await.unwrap()
}
fn login(who: &str) -> Login {
    Login { provider: "test".into(), subject: who.into(), name: who.into(), verified_email: Some(format!("{who}@example.com")), passkey: None }
}
fn refused<T: std::fmt::Debug>(r: Result<T>, code: &str) {
    assert_eq!(r.unwrap_err().code, code);
}
/// A server where root is the first user.
async fn server(rule: &str) -> (TempDir, Identity, SignIn) {
    let folder = tempfile::tempdir().unwrap();
    let i = open(folder.path(), rule).await;
    let code = i.setup_code().await.unwrap().unwrap();
    let root = i.sign_in(login("root"), Ticket::Setup(code)).await.unwrap();
    (folder, i, root)
}
async fn sign_in(i: &Identity, who: &str) -> SignIn {
    i.sign_in(login(who), Ticket::None).await.unwrap()
}
/// As an app: a device key for the workspace.
async fn access(i: &Identity, s: &SignIn, w: WorkspaceId) -> Access {
    let keys = i.add_device(&s.account, None, "Phone", &[w]).await.unwrap();
    i.check_key(&keys[0].key).await.unwrap()
}
async fn invited(i: &Identity, by: &Access, who: &str) -> SignIn {
    let code = i.invite(by, None).await.unwrap().code;
    i.sign_in(login(who), Ticket::Invite(code)).await.unwrap()
}

#[tokio::test]
async fn the_first_user() {
    let folder = tempfile::tempdir().unwrap();
    let i = open(folder.path(), "true").await;
    let code = i.setup_code().await.unwrap().unwrap();
    refused(i.sign_in(login("eve"), Ticket::None).await, "setup.needed");
    refused(i.sign_in(login("eve"), Ticket::Invite(code.clone())).await, "setup.needed");
    refused(i.sign_in(login("eve"), Ticket::Setup("1234".into())).await, "setup.wrong_code");
    let root = i.sign_in(login("root"), Ticket::Setup(code.to_lowercase())).await.unwrap();
    assert!(root.is_new && i.user(root.account.user()).await.unwrap().super_admin);
    let homes = i.homes(&root.account).await.unwrap();
    assert_eq!(homes, [Home { id: root.open, name: "root's workspace".into(), is_owner: true, is_default: true }]);
    assert_eq!(i.setup_code().await.unwrap(), None);
    // The code is worth nothing now.
    let ben = i.sign_in(login("ben"), Ticket::Setup(code)).await.unwrap();
    assert!(!i.user(ben.account.user()).await.unwrap().super_admin);
    let again = sign_in(&i, "root").await;
    assert_eq!((again.is_new, again.account.user(), again.open), (false, root.account.user(), root.open));
    drop(i);
    let i = open(folder.path(), "true").await;
    assert_eq!(i.setup_code().await.unwrap(), None);
    assert_eq!(sign_in(&i, "root").await.open, root.open);
}

#[tokio::test]
async fn who_may_sign_up() {
    let (_f, i, _) = server("false").await;
    refused(i.sign_in(login("ben"), Ticket::None).await, "registration.closed");
    refused(i.sign_in(login("ben"), Ticket::Invite("abc".into())).await, "invite.invalid");
    let (_f, i, _) = server("*@example.com").await;
    sign_in(&i, "ben").await;
    refused(i.sign_in(Login { verified_email: None, ..login("eve") }, Ticket::None).await, "registration.closed");
    refused(i.sign_in(Login { verified_email: Some("eve@evil.org".into()), ..login("eve") }, Ticket::None).await, "registration.closed");
    // The same address at another provider is not the same person.
    let other = Login { provider: "other".into(), verified_email: Some(" BEN@example.com".into()), ..login("ben") };
    refused(i.sign_in(other.clone(), Ticket::None).await, "login.email_in_use");
    // The same id at another provider neither.
    let third = Login { provider: "other".into(), verified_email: Some("other@example.com".into()), ..login("ben") };
    assert!(i.sign_in(third, Ticket::None).await.unwrap().is_new);
}

#[tokio::test]
async fn invites() {
    let (_f, i, root) = server("false").await;
    let by = access(&i, &root, root.open).await;
    let new = i.invite(&by, None).await.unwrap();
    assert_eq!(i.preview_invite(&new.code).await.unwrap(), InvitePreview { workspace: "root's workspace".into(), by: "root".into() });
    let ben = i.sign_in(login("ben"), Ticket::Invite(new.code.to_lowercase())).await.unwrap();
    assert_eq!((ben.is_new, ben.open), (true, root.open));
    let homes = i.homes(&ben.account).await.unwrap();
    assert_eq!(homes.iter().map(|h| (&*h.name, h.is_owner, h.is_default)).collect::<Vec<_>>(), [("ben's workspace", true, true), ("root's workspace", false, false)]);
    refused(i.sign_in(login("eve"), Ticket::Invite(new.code)).await, "invite.invalid"); // once only

    // Members can invite too, also people with an account.
    let ben_in = access(&i, &ben, root.open).await;
    invited(&i, &ben_in, "cleo").await;
    let code = i.invite(&by, None).await.unwrap();
    let again = i.sign_in(login("cleo"), Ticket::Invite(code.code.clone())).await.unwrap();
    assert_eq!((again.is_new, again.open), (false, root.open));
    assert_eq!(i.invites(&ben_in).await.unwrap(), [InviteInfo { id: code.id, by: root.account.user(), expires: code.expires }], "a member does not use it up");

    refused(i.withdraw_invite(&ben_in, code.id).await, "invite.not_found");
    i.withdraw_invite(&by, code.id).await.unwrap();
    refused(i.preview_invite(&code.code).await, "invite.invalid");
    let bens = i.invite(&ben_in, None).await.unwrap();
    i.withdraw_invite(&by, bens.id).await.unwrap(); // the owner may

    let old = i.invite(&by, None).await.unwrap().code;
    let long = i.invite(&by, Some(DAY * 1000)).await.unwrap().code;
    i.move_time(DAY * 7);
    refused(i.sign_in(login("dan"), Ticket::Invite(old)).await, "invite.invalid");
    assert_eq!(i.invites(&by).await.unwrap().len(), 1);
    i.move_time(DAY * 23);
    refused(i.preview_invite(&long).await, "invite.invalid");

    // Ends with the access of the one who made it.
    let left = i.invite(&ben_in, None).await.unwrap().code;
    i.remove_member(&by, ben.account.user()).await.unwrap();
    refused(i.sign_in(login("dan"), Ticket::Invite(left)).await, "invite.invalid");
    refused(i.invite(&ben_in, None).await, "workspace.not_found");
    refused(i.invites(&ben_in).await, "workspace.not_found");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_invite_works_once_also_at_the_same_time() {
    let (_f, i, root) = server("false").await;
    let by = access(&i, &root, root.open).await;
    let code = i.invite(&by, None).await.unwrap().code;
    let tries: Vec<_> = (0..10)
        .map(|n| {
            let (i, code) = (i.clone(), code.clone());
            tokio::spawn(async move { i.sign_in(login(&format!("u{n}")), Ticket::Invite(code)).await.is_ok() })
        })
        .collect();
    let mut ok = 0;
    for t in tries {
        ok += t.await.unwrap() as usize;
    }
    assert_eq!((ok, i.users(&root.account).await.unwrap().len()), (1, 2));
}

#[tokio::test]
async fn adding_somebody_with_an_account() {
    let (_f, i, root) = server("true").await;
    let (ben, cleo) = (sign_in(&i, "ben").await, sign_in(&i, "cleo").await);
    let by = access(&i, &root, root.open).await;
    let (b, c) = (ben.account.user(), cleo.account.user());
    assert_eq!(i.add_member(&by, " Ben@Example.com ").await.unwrap(), b);
    assert!(i.homes(&ben.account).await.unwrap().iter().any(|h| h.id == root.open && !h.is_owner && !h.is_default));
    access(&i, &ben, root.open).await;
    refused(i.add_member(&by, &b.to_string()).await, "member.exists");
    refused(i.add_member(&by, "nobody@example.com").await, "user.not_found");
    refused(i.add_member(&by, "").await, "user.not_found");

    // Only the owner, and only as a person.
    let ben_in = access(&i, &ben, root.open).await;
    refused(i.add_member(&ben_in, &c.to_string()).await, "forbidden");
    let key = i.create_api_key(&by, "Script", None).await.unwrap().key;
    let script = i.check_key(&key).await.unwrap();
    assert!(i.add_member(&script, &c.to_string()).await.is_err());

    i.set_disabled(&root.account, c, true).await.unwrap();
    refused(i.add_member(&by, "cleo@example.com").await, "user.not_found");
    i.set_disabled(&root.account, c, false).await.unwrap();
    for n in 0..2 {
        let w = i.create_workspace(&cleo.account, &format!("c{n}")).await.unwrap();
        i.add_member(&access(&i, &cleo, w).await, &b.to_string()).await.unwrap();
    }
    i.create_workspace(&ben.account, "fifth").await.unwrap();
    refused(i.add_member(&access(&i, &cleo, cleo.open).await, &b.to_string()).await, "limit.workspaces");
    assert_eq!(i.add_member(&by, &c.to_string()).await.unwrap(), c);
    assert!(i.audit(&root.account).await.unwrap().iter().any(|e| e.what == "member.added"));
}

#[tokio::test]
async fn limits() {
    let (_f, i, root) = server("true").await;
    for n in 0..2 {
        i.create_workspace(&root.account, &format!("w{n}")).await.unwrap();
    }
    refused(i.create_workspace(&root.account, "w3").await, "limit.owned_workspaces");
    let ben = sign_in(&i, "ben").await;
    let homes = i.homes(&root.account).await.unwrap();
    for h in &homes {
        let by = access(&i, &root, h.id).await;
        let code = i.invite(&by, None).await.unwrap().code;
        i.sign_in(login("ben"), Ticket::Invite(code)).await.unwrap();
    }
    i.create_workspace(&ben.account, "fifth").await.unwrap();
    refused(i.create_workspace(&ben.account, "sixth").await, "limit.workspaces");
    let cleo = sign_in(&i, "cleo").await;
    let code = i.invite(&access(&i, &cleo, cleo.open).await, None).await.unwrap().code;
    refused(i.sign_in(login("ben"), Ticket::Invite(code.clone())).await, "limit.workspaces");
    assert!(i.preview_invite(&code).await.is_ok(), "it was not used up");
    // Ben owns 2, so he can take one more.
    for (n, h) in homes.iter().take(2).enumerate() {
        let r = i.hand_over(&access(&i, &root, h.id).await, ben.account.user()).await;
        if n == 0 { r.unwrap() } else { refused(r, "limit.owned_workspaces") }
    }
    i.create_workspace(&root.account, "now possible").await.unwrap();
}

#[tokio::test]
async fn keys() {
    let (_f, i, root) = server("true").await;
    let phone = i.add_device(&root.account, None, "Phone", &[root.open]).await.unwrap().remove(0);
    assert!(!format!("{phone:?}").contains(&phone.key));
    let by = i.check_key(&phone.key).await.unwrap();
    assert_eq!((by.user(), by.workspace(), by.key()), (root.account.user(), root.open, phone.id));
    let script = i.create_api_key(&by, "Backup", Some(DAY)).await.unwrap();
    let bot = i.check_key(&script.key).await.unwrap();
    assert_eq!(bot.kind(), KeyKind::Api);

    // A script may not change who has access.
    refused(i.create_api_key(&bot, "x", None).await, "interactive_only");
    refused(i.api_keys(&bot).await, "interactive_only");
    refused(i.revoke_api_key(&bot, script.id).await, "interactive_only");
    refused(i.invite(&bot, None).await, "interactive_only");
    refused(i.remove_member(&bot, by.user()).await, "interactive_only");
    refused(i.hand_over(&bot, by.user()).await, "interactive_only");

    let wrong = format!("{}0", &phone.key[..phone.key.len() - 1]);
    let wrong = if wrong == phone.key { format!("{}1", &phone.key[..phone.key.len() - 1]) } else { wrong };
    for bad in ["", "tdb_", "tdb_x_y", &phone.key[4..], &wrong, &format!("tdb_{}_{}", script.id, &phone.key[31..]), &format!("tdb_{}_x", Id::<()>::new())] {
        refused(i.check_key(bad).await, "key.invalid");
    }
    let listed = i.api_keys(&by).await.unwrap();
    assert_eq!((listed.len(), &*listed[0].name), (1, "Backup"), "devices are not in it");
    let used = listed[0].used.unwrap();
    i.check_key(&script.key).await.unwrap();
    assert_eq!(i.api_keys(&by).await.unwrap()[0].used, Some(used));
    i.move_time(MIN * 6);
    i.check_key(&script.key).await.unwrap();
    assert!(i.api_keys(&by).await.unwrap()[0].used.unwrap() > used);
    i.move_time(DAY);
    refused(i.check_key(&script.key).await, "key.expired");
    assert_eq!(i.api_keys(&by).await.unwrap(), []);

    // Only one's own.
    let ben = invited(&i, &by, "ben").await;
    let bens = access(&i, &ben, root.open).await;
    let key = i.create_api_key(&by, "x", None).await.unwrap();
    assert_eq!(i.api_keys(&bens).await.unwrap(), []);
    refused(i.revoke_api_key(&bens, key.id).await, "key.not_found");
    refused(i.revoke_api_key(&by, phone.id).await, "key.not_found");
    i.revoke_api_key(&by, key.id).await.unwrap();
    refused(i.check_key(&key.key).await, "key.revoked");
    // Whoever does not know the secret does not learn that it existed.
    refused(i.check_key(&format!("tdb_{}_x", key.id)).await, "key.invalid");
    i.sign_out(&by).await.unwrap();
    refused(i.check_key(&phone.key).await, "key.revoked");
    i.clean_up().await.unwrap();
    refused(i.check_key(&phone.key).await, "key.revoked");
    i.move_time(DAY * 366);
    i.clean_up().await.unwrap();
    refused(i.check_key(&phone.key).await, "key.invalid");
}

#[tokio::test]
async fn devices() {
    let (_f, i, root) = server("true").await;
    let ben = sign_in(&i, "ben").await;
    let second = i.create_workspace(&root.account, "Second").await.unwrap();
    refused(i.add_device(&ben.account, None, "Mac", &[ben.open, second]).await, "workspace.not_found");
    assert_eq!(i.devices(&ben.account).await.unwrap(), [], "all or nothing");

    let first = i.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0);
    let KeyKind::Device(mac) = i.check_key(&first.key).await.unwrap().kind() else { panic!() };
    refused(i.add_device(&ben.account, Some(mac), "Mac", &[ben.open]).await, "device.not_found");
    let more = i.add_device(&root.account, Some(mac), "Mac", &[root.open, second, second]).await.unwrap();
    assert_eq!(more.len(), 2);
    refused(i.check_key(&first.key).await, "key.revoked"); // replaced
    i.add_device(&root.account, None, "Phone", &[root.open]).await.unwrap();
    let all = i.devices(&root.account).await.unwrap();
    assert_eq!(all.iter().map(|d| (&*d.name, d.workspaces.len())).collect::<Vec<_>>(), [("Mac", 2), ("Phone", 1)]);
    refused(i.revoke_device(&ben.account, mac).await, "device.not_found");
    i.revoke_device(&root.account, mac).await.unwrap();
    for k in more {
        refused(i.check_key(&k.key).await, "key.revoked");
    }
    assert_eq!(i.devices(&root.account).await.unwrap().len(), 1);
}

#[tokio::test]
async fn leaving_and_deleting() {
    let (f, i, root) = server("true").await;
    let by = access(&i, &root, root.open).await;
    let ben = invited(&i, &by, "ben").await;
    let bens = access(&i, &ben, root.open).await;
    let bens_home = i.homes(&ben.account).await.unwrap()[0].id;
    let (ben_key, home_key) = (i.create_api_key(&bens, "x", None).await.unwrap(), i.add_device(&ben.account, None, "Mac", &[bens_home]).await.unwrap().remove(0));
    refused(i.remove_member(&bens, by.user()).await, "forbidden");
    refused(i.remove_member(&by, by.user()).await, "owner_must_stay");
    refused(i.hand_over(&bens, bens.user()).await, "forbidden");
    i.set_default(&ben.account, root.open).await.unwrap();
    i.remove_member(&by, ben.account.user()).await.unwrap();
    refused(i.check_key(&ben_key.key).await, "key.revoked");
    i.check_key(&home_key.key).await.unwrap();
    let homes = i.homes(&ben.account).await.unwrap();
    assert_eq!((homes.len(), homes[0].id, homes[0].is_default), (1, bens_home, true));
    refused(i.set_default(&ben.account, root.open).await, "workspace.not_found");

    refused(i.delete_workspace(&ben.account, root.open).await, "workspace.not_found");
    refused(i.delete_workspace(&ben.account, bens_home).await, "workspace.last");
    let cleo = invited(&i, &i.check_key(&home_key.key).await.unwrap(), "cleo").await;
    refused(i.delete_workspace(&cleo.account, bens_home).await, "forbidden");
    // Ben's only one, by the super admin: he gets a new one.
    i.delete_workspace(&root.account, bens_home).await.unwrap();
    refused(i.check_key(&home_key.key).await, "key.revoked");
    let homes = i.homes(&ben.account).await.unwrap();
    assert!(homes.len() == 1 && homes[0].id != bens_home && homes[0].is_default);
    assert_eq!(i.homes(&cleo.account).await.unwrap().len(), 1);
    let own = i.create_workspace(&ben.account, "Own").await.unwrap();
    i.delete_workspace(&ben.account, homes[0].id).await.unwrap();
    assert_eq!(sign_in(&i, "ben").await.open, own);
    drop((i, f));
}

#[tokio::test]
async fn super_admins() {
    let (_f, i, root) = server("true").await;
    let ben = sign_in(&i, "ben").await;
    let (r, b) = (root.account.user(), ben.account.user());
    refused(i.users(&ben.account).await, "forbidden");
    refused(i.audit(&ben.account).await, "forbidden");
    refused(i.all_workspaces(&ben.account).await, "forbidden");
    refused(i.set_disabled(&ben.account, r, true).await, "forbidden");
    refused(i.set_super_admin(&ben.account, b, true).await, "forbidden");
    refused(i.set_super_admin(&root.account, r, false).await, "last_super_admin");
    refused(i.set_disabled(&root.account, r, true).await, "last_super_admin");
    refused(i.set_disabled(&root.account, Id::new(), true).await, "user.not_found");
    assert_eq!(i.all_workspaces(&root.account).await.unwrap()[1], WorkspaceInfo { id: ben.open, name: "ben's workspace".into(), owner: b, members: 1 });

    let key = i.add_device(&ben.account, None, "Mac", &[ben.open]).await.unwrap().remove(0);
    let access = i.check_key(&key.key).await.unwrap();
    let cleo = invited(&i, &access, "cleo").await;
    let invite = i.invite(&access, None).await.unwrap().code;
    refused(i.replace_owner(&root.account, ben.open, cleo.account.user()).await, "forbidden");
    let session = i.start_session(&ben.account);
    i.session(&session).await.unwrap();
    i.set_disabled(&root.account, b, true).await.unwrap();
    refused(i.session(&session).await, "session.ended");
    refused(i.check_key(&key.key).await, "user.disabled"); // not `key.revoked`: the data stays on the device
    refused(i.sign_in(login("ben"), Ticket::None).await, "user.disabled");
    refused(i.invite(&access, None).await, "user.disabled");
    refused(i.homes(&ben.account).await, "user.disabled");
    refused(i.preview_invite(&invite).await, "invite.invalid");
    refused(i.replace_owner(&ben.account, ben.open, cleo.account.user()).await, "user.disabled");
    refused(i.replace_owner(&root.account, ben.open, r).await, "member.not_found");
    i.replace_owner(&root.account, ben.open, cleo.account.user()).await.unwrap();
    i.set_disabled(&root.account, b, false).await.unwrap();
    refused(i.session(&session).await, "session.ended");
    i.check_key(&key.key).await.unwrap();
    assert_eq!(i.homes(&ben.account).await.unwrap()[0].is_owner, false);

    i.set_super_admin(&root.account, b, true).await.unwrap();
    i.set_super_admin(&ben.account, r, false).await.unwrap();
    refused(i.users(&root.account).await, "forbidden");
    let log = i.audit(&ben.account).await.unwrap();
    assert_eq!((&*log[0].what, log[0].by, &*log[0].about), ("super_admin.removed", Some(b), &*r.to_string()));
}

#[tokio::test]
async fn sessions_and_logins() {
    let (_f, i, root) = server("true").await;
    let token = i.start_session(&root.account);
    assert_eq!(i.session(&token).await.unwrap().user(), root.account.user());
    refused(i.session("x").await, "session.ended");
    i.move_time(MIN * 10);
    refused(i.session(&token).await, "session.ended");
    let token = i.start_session(&root.account);
    i.end_session(&token);
    refused(i.session(&token).await, "session.ended");

    let ben = sign_in(&i, "ben").await;
    let google = Login { provider: "google".into(), subject: "7".into(), ..login("root") };
    i.link_login(&root.account, google.clone()).await.unwrap();
    i.link_login(&root.account, google.clone()).await.unwrap();
    refused(i.link_login(&ben.account, google.clone()).await, "login.taken");
    assert_eq!(i.sign_in(google, Ticket::None).await.unwrap().account.user(), root.account.user());
    assert_eq!(i.logins(&root.account).await.unwrap().len(), 2);
    refused(i.unlink_login(&ben.account, "google", "7").await, "login.not_found");
    i.unlink_login(&root.account, "test", "root").await.unwrap();
    refused(i.unlink_login(&root.account, "google", "7").await, "login.last");
    assert_eq!(i.logins(&root.account).await.unwrap().len(), 1);

    i.rename_user(&ben.account, "  Ben\n \u{7}Smith ").await.unwrap();
    assert_eq!(i.user(ben.account.user()).await.unwrap().name, "Ben Smith");
}

/// The server can stop between the two files that a change touches.
#[tokio::test]
async fn unfinished_changes_are_made_up_for() {
    let folder = tempfile::tempdir().unwrap();
    let all = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
    let i = Identity::open(all.clone(), Registration::Everybody).await.unwrap();
    let code = i.setup_code().await.unwrap().unwrap();
    let root = i.sign_in(login("root"), Ticket::Setup(code)).await.unwrap();
    let by = access(&i, &root, root.open).await;
    let (ben, cleo) = (invited(&i, &by, "ben").await, sign_in(&i, "cleo").await);
    let key = i.add_device(&ben.account, None, "Mac", &[root.open]).await.unwrap().remove(0);
    let (r, b): (UserId, UserId) = (root.account.user(), ben.account.user());
    let w = all.get(root.open).unwrap();
    // Only the first half of each.
    w.remove_member(r, b).await.unwrap();
    w.add_member(r, cleo.account.user()).await.unwrap();
    all.delete(cleo.open).await.unwrap();
    let extra = all.create("Extra", b).await.unwrap().id();
    drop((i, all, w, by));
    let i = open(folder.path(), "true").await;
    refused(i.check_key(&key.key).await, "key.revoked");
    let ids = |h: Vec<Home>| h.into_iter().map(|h| h.id).collect::<Vec<_>>();
    assert!(ids(i.homes(&ben.account).await.unwrap()).contains(&extra));
    let homes = i.homes(&cleo.account).await.unwrap();
    assert_eq!((homes.len(), homes[0].id, homes[0].is_default), (1, root.open, true));
}

#[tokio::test]
async fn a_broken_workspace_hides_no_others() {
    let (f, i, root) = server("true").await;
    let bad = i.create_workspace(&root.account, "Bad").await.unwrap();
    drop(i);
    for end in ["", "-wal", "-shm"] {
        let _ = std::fs::write(f.path().join(bad.to_string()).join(format!("db.sqlite{end}")), "x".repeat(5000));
    }
    let i = open(f.path(), "true").await;
    let names: Vec<_> = i.homes(&root.account).await.unwrap().into_iter().map(|h| h.name).collect();
    assert_eq!(names, ["root's workspace", "(cannot be opened)"]);
    assert_eq!(i.all_workspaces(&root.account).await.unwrap().len(), 2);
}

#[tokio::test]
async fn secrets_are_not_stored() {
    let (f, i, root) = server("true").await;
    let by = access(&i, &root, root.open).await;
    let (key, invite) = (i.create_api_key(&by, "x", None).await.unwrap().key, i.invite(&by, None).await.unwrap().code);
    let token = i.start_session(&root.account);
    drop(i);
    for file in ["server.sqlite", "server.sqlite-wal"] {
        let Ok(bytes) = std::fs::read(f.path().join(file)) else { continue };
        for secret in [&key[31..], &invite, &invite.replace('-', ""), &token] {
            assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()));
        }
    }
}

#[tokio::test]
async fn small_print() {
    let (_f, i, root) = server("true").await;
    let ben = sign_in(&i, "ben").await;
    let (r, b) = (root.account.user(), ben.account.user());
    // The default opens first, not the oldest.
    let second = i.create_workspace(&root.account, "Second").await.unwrap();
    i.set_default(&root.account, second).await.unwrap();
    assert_eq!(sign_in(&i, "root").await.open, second);
    // A key of the same user in another workspace.
    let (here, there) = (access(&i, &root, root.open).await, access(&i, &root, second).await);
    let key = i.create_api_key(&here, "x", None).await.unwrap();
    refused(i.revoke_api_key(&there, key.id).await, "key.not_found");
    assert_eq!(i.api_keys(&there).await.unwrap(), []);
    // Somebody disabled does not count as the other super admin.
    i.set_super_admin(&root.account, b, true).await.unwrap();
    i.set_disabled(&root.account, b, true).await.unwrap();
    refused(i.set_super_admin(&root.account, r, false).await, "last_super_admin");
    // Signed in just before being disabled.
    refused(i.session(&i.start_session(&ben.account)).await, "user.disabled");
}

#[tokio::test]
async fn disabled_users_are_strangers_to_the_workspaces() {
    let folder = tempfile::tempdir().unwrap();
    let all = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
    let i = Identity::open(all.clone(), Registration::Everybody).await.unwrap();
    let root = i.sign_in(login("root"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let ben = sign_in(&i, "ben").await;
    let b = ben.account.user();
    i.set_disabled(&root.account, b, true).await.unwrap();
    refused(all.get(ben.open).unwrap().check(Some(b), &[], true).await, "workspace.not_found");
    drop((i, all));
    let all = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
    let i = Identity::open(all.clone(), Registration::Everybody).await.unwrap();
    refused(all.get(ben.open).unwrap().check(Some(b), &[], true).await, "workspace.not_found");
    i.set_disabled(&root.account, b, false).await.unwrap();
    all.get(ben.open).unwrap().check(Some(b), &[], true).await.unwrap();
}

#[tokio::test]
async fn passkeys() {
    let (_f, i, root) = server("false").await;
    let by = access(&i, &root, root.open).await;
    let handle: UserId = Id::new();
    let key = |s: &str| Login { provider: PASSKEY.into(), subject: s.into(), name: "Ben".into(), verified_email: None, passkey: Some(Passkey { data: "1".into(), user: handle }) };
    refused(i.check_sign_up(key("a"), Ticket::None).await, "registration.closed");
    let code = i.invite(&by, None).await.unwrap().code;
    i.check_sign_up(key("a"), Ticket::Invite(code.clone())).await.unwrap();
    let ben = i.sign_in(key("a"), Ticket::Invite(code)).await.unwrap();
    assert_eq!((ben.is_new, ben.account.user()), (true, handle));
    assert_eq!(i.passkey("a").await, Ok(Some((handle, "1".into()))));
    i.update_passkey("a", "2".into()).await.unwrap();
    assert_eq!((i.passkey("a").await, i.passkey("b").await), (Ok(Some((handle, "2".into()))), Ok(None)));
    i.link_login(&ben.account, key("b")).await.unwrap();
    i.unlink_login(&ben.account, PASSKEY, "a").await.unwrap();
    refused(i.unlink_login(&ben.account, PASSKEY, "b").await, "login.last");
}

#[tokio::test]
async fn recovery_codes() {
    let (f, i, root) = server("true").await;
    let ben = sign_in(&i, "ben").await;
    let old = i.new_recovery_codes(&root.account).await.unwrap();
    let codes = i.new_recovery_codes(&root.account).await.unwrap();
    let bens = i.new_recovery_codes(&ben.account).await.unwrap();
    refused(i.recover(&old[0]).await, "recovery.invalid");
    let s = i.recover(&codes[0].to_lowercase()).await.unwrap();
    assert_eq!((s.account.user(), s.open), (root.account.user(), root.open));
    refused(i.recover(&codes[0]).await, "recovery.invalid");
    assert_eq!(i.recovery_codes_left(&root.account).await, Ok(7));
    i.set_disabled(&root.account, ben.account.user(), true).await.unwrap();
    refused(i.recover(&bens[0]).await, "user.disabled");

    // From whoever runs the server, while it runs.
    let run = |args: &[&str]| admin(f.path(), args);
    let r = root.account.user().to_string();
    let text = run(&["recover", "ROOT@example.com"]).unwrap();
    let code = text.lines().last().unwrap();
    assert_eq!(i.recover(code).await.unwrap().account.user(), root.account.user());
    refused(i.recover(code).await, "recovery.invalid");
    let text = run(&["recover", &r]).unwrap();
    assert_eq!(i.recovery_codes_left(&root.account).await, Ok(7));
    i.move_time(MIN * 61);
    refused(i.recover(text.lines().last().unwrap()).await, "recovery.invalid");
    i.recover(&codes[1]).await.unwrap();
}

#[tokio::test]
async fn admin_commands() {
    let folder = tempfile::tempdir().unwrap();
    refused(admin(folder.path(), &["users"]), "admin.no_server");
    assert!(!folder.path().join("server.sqlite").exists());
    let (f, i, root) = server("true").await;
    let run = |args: &[&str]| admin(f.path(), args);
    let ben = sign_in(&i, "ben").await;
    let (r, b) = (root.account.user(), ben.account.user());
    refused(run(&["super-admin", "remove", "root@example.com"]), "last_super_admin");
    assert!(i.user(r).await.unwrap().super_admin);
    refused(run(&["super-admin", "add", "nobody"]), "user.not_found");
    run(&["super-admin", "add", "ben@example.com"]).unwrap();
    run(&["super-admin", "remove", &r.to_string()]).unwrap();
    assert!(!i.user(r).await.unwrap().super_admin && i.user(b).await.unwrap().super_admin);
    let key = i.add_device(&ben.account, None, "Mac", &[ben.open]).await.unwrap().remove(0).key;
    let other = i.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0).key;
    assert!(run(&["sign-out", "ben@example.com"]).unwrap().starts_with("Ended 1 "));
    refused(i.check_key(&key).await, "key.revoked");
    i.check_key(&other).await.unwrap();
    let users = run(&["users"]).unwrap();
    assert!(users.contains(&format!("{b}  ben  ben@example.com  super admin")), "{users}");
    assert!(run(&["what"]).unwrap().contains("recover <user>"));
}

#[tokio::test]
async fn pairing() {
    let (_f, i, root) = server("true").await;
    let by = access(&i, &root, root.open).await;
    let new = i.start_pairing("New\nphone");
    assert_eq!(i.finish_pairing(&new.secret).await.unwrap().is_none(), true);
    refused(i.finish_pairing(&new.code).await, "pairing.invalid");
    refused(i.preview_pairing(&by, "0000-0000").await, "pairing.invalid");
    assert_eq!(i.preview_pairing(&by, &new.code.to_lowercase().replace('-', "")).await.unwrap(), "Newphone");
    let script = i.check_key(&i.create_api_key(&by, "x", None).await.unwrap().key).await.unwrap();
    refused(i.approve_pairing(&script, &new.code).await, "interactive_only");
    i.approve_pairing(&by, &new.code).await.unwrap();
    refused(i.approve_pairing(&by, &new.code).await, "pairing.invalid");
    let key = i.finish_pairing(&new.secret).await.unwrap().unwrap();
    let access_new = i.check_key(&key.key).await.unwrap();
    assert_eq!((access_new.user(), access_new.workspace()), (by.user(), by.workspace()));
    assert!(matches!(access_new.kind(), KeyKind::Device(_)));
    refused(i.finish_pairing(&new.secret).await, "pairing.invalid");

    let (a, b) = (i.start_pairing("a"), i.start_pairing("b"));
    i.approve_pairing(&by, &a.code).await.unwrap();
    assert!(i.finish_pairing(&b.secret).await.unwrap().is_none());
    i.move_time(MIN * 10);
    refused(i.finish_pairing(&a.secret).await, "pairing.invalid");
    refused(i.preview_pairing(&by, &b.code).await, "pairing.invalid");
    // Removed after allowing it.
    let ben = invited(&i, &by, "ben").await;
    let bens = access(&i, &ben, root.open).await;
    let new = i.start_pairing("c");
    i.approve_pairing(&bens, &new.code).await.unwrap();
    i.remove_member(&by, ben.account.user()).await.unwrap();
    refused(i.finish_pairing(&new.secret).await, "workspace.not_found");
}

#[tokio::test]
async fn browsers() {
    let (folder, i, root) = server("true").await;
    let ben = sign_in(&i, "ben").await;
    let token = i.start_browser(&root.account).await.unwrap();
    let me = i.browser(&token).await.unwrap();
    assert_eq!(me.user(), root.account.user());
    i.fresh_browser(&token).await.unwrap();
    refused(i.browser("x").await, "session.ended");
    // The same rights as with a device, but only in the user's own workspaces.
    let a = i.enter(&me, root.open).await.unwrap();
    assert_eq!((a.kind(), a.person().unwrap(), a.workspace()), (KeyKind::Browser, me.user(), root.open));
    i.invite(&a, None).await.unwrap();
    refused(i.sign_out(&a).await, "key.required");
    refused(i.enter(&me, ben.open).await, "workspace.not_found");
    // It survives a restart, and is not in the file.
    let files = std::fs::read(folder.path().join("server.sqlite")).unwrap();
    assert!(!files.windows(token.len()).any(|w| w == token.as_bytes()));
    drop(i);
    let i = open(folder.path(), "true").await;
    // It ends an hour after it was last used,
    for _ in 0..12 {
        i.browser(&token).await.unwrap();
        i.move_time(MIN * 59);
    }
    refused(i.fresh_browser(&token).await, "session.confirm");
    // and after 12 hours in any case.
    i.browser(&token).await.unwrap();
    i.move_time(MIN * 13);
    refused(i.browser(&token).await, "session.ended");
    let token = i.start_browser(&root.account).await.unwrap();
    i.move_time(MIN * 60);
    refused(i.browser(&token).await, "session.ended");

    let (one, two, bens) = (i.start_browser(&root.account).await.unwrap(), i.start_browser(&root.account).await.unwrap(), i.start_browser(&ben.account).await.unwrap());
    i.end_browser(&one).await.unwrap();
    refused(i.browser(&one).await, "session.ended");
    i.clean_up().await.unwrap();
    i.browser(&two).await.unwrap();
    i.end_browsers(&root.account).await.unwrap();
    refused(i.browser(&two).await, "session.ended");
    i.set_disabled(&root.account, ben.account.user(), true).await.unwrap();
    refused(i.browser(&bens).await, "session.ended");
    refused(i.start_browser(&ben.account).await, "user.disabled");
    i.set_disabled(&root.account, ben.account.user(), false).await.unwrap();
    refused(i.browser(&bens).await, "session.ended");
    let bens = i.start_browser(&ben.account).await.unwrap();
    admin(folder.path(), &["sign-out", &ben.account.user().to_string()]).unwrap();
    refused(i.browser(&bens).await, "session.ended");
}

mod listener {
    use twodb_contract::prelude::*;
    contract!("listener");
}
/// Who the event `MemberAdded` told a plugin about, in this workspace.
async fn told(all: &Workspaces, w: WorkspaceId) -> Vec<String> {
    let read = |c: &rusqlite::Connection| {
        let mut q = c.prepare("SELECT payload ->> 'user' FROM _kernel_job WHERE name = 'kernel.member.added' ORDER BY id").unwrap();
        Ok::<_, twodb_contract::Error>(q.query_map([], |r| r.get(0)).unwrap().collect::<std::result::Result<_, _>>().unwrap())
    };
    all.get(w).unwrap().transaction(read).await.unwrap()
}

#[tokio::test]
async fn plugins_hear_of_new_members_and_know_names() {
    let folder = tempfile::tempdir().unwrap();
    let all = || {
        let listeners = [("kernel.member.added", vec![<listener::Contract as twodb_contract::ContractInfo>::ID])].into();
        Workspaces::open(folder.path(), Tables { listeners, ..Default::default() }, Keys::default()).unwrap()
    };
    let w = all();
    let i = Identity::open(w.clone(), "true".parse().unwrap()).await.unwrap();
    let code = i.setup_code().await.unwrap().unwrap();
    let root = i.sign_in(login("root"), Ticket::Setup(code)).await.unwrap();
    let id = |s: &SignIn| s.account.user().to_string();
    assert_eq!(told(&w, root.open).await, [id(&root)], "the one who creates it");
    let by = access(&i, &root, root.open).await;
    let new = invited(&i, &by, "new").await;
    let old = sign_in(&i, "old").await;
    let code = i.invite(&by, None).await.unwrap().code;
    i.sign_in(login("old"), Ticket::Invite(code)).await.unwrap();
    let ben = sign_in(&i, "ben").await;
    i.add_member(&by, "ben@example.com").await.unwrap();
    assert_eq!(told(&w, root.open).await, [id(&root), id(&new), id(&old), id(&ben)]);
    // Somebody who is in already is not new. Somebody who comes back is.
    let code = i.invite(&by, None).await.unwrap().code;
    i.sign_in(login("old"), Ticket::Invite(code)).await.unwrap();
    assert_eq!(told(&w, root.open).await.len(), 4);
    i.remove_member(&by, ben.account.user()).await.unwrap();
    i.add_member(&by, "ben@example.com").await.unwrap();
    assert_eq!(told(&w, root.open).await.len(), 5);
    let second = i.create_workspace(&ben.account, "Second").await.unwrap();
    assert_eq!(told(&w, second).await, [id(&ben)]);

    assert_eq!(w.user_name(ben.account.user()).as_deref(), Some("ben"));
    i.rename_user(&ben.account, "Benjamin").await.unwrap();
    assert_eq!(w.user_name(ben.account.user()).as_deref(), Some("Benjamin"));
    assert_eq!(w.user_name(Id::new()), None);
    drop((i, w));
    let w = all();
    let _i = Identity::open(w.clone(), "true".parse().unwrap()).await.unwrap();
    assert_eq!(w.user_name(ben.account.user()).as_deref(), Some("Benjamin"), "also after a restart");
}

#[tokio::test]
async fn keys_with_limits() {
    let (folder, i, root) = server("true").await;
    let by = access(&i, &root, root.open).await;
    let wanted = Limits { calls: vec!["decode".into(), "tworouter.models.list".into()], reads: vec!["decode".into()], changes: vec!["decode__memory".into()] };
    let new = i.start_limited_pairing("Worker", Some(wanted.clone()));
    i.approve_pairing(&by, &new.code).await.unwrap();
    let key = i.finish_pairing(&new.secret).await.unwrap().unwrap().key;
    let worker = i.check_key(&key).await.unwrap();
    assert_eq!(worker.limits(), Some(&wanted));
    assert!(matches!(worker.kind(), KeyKind::Device(_)));
    for (method, can) in [("decode.x", true), ("decode", true), ("decoder.x", false), ("tworouter.models.list", true), ("tworouter.models", false), ("tworouter", false), ("", false)] {
        assert_eq!(wanted.can_call(method), can, "{method}");
    }
    // It lets nobody in.
    refused(worker.person(), "interactive_only");
    refused(i.create_api_key(&worker, "x", None).await, "interactive_only");
    refused(i.invite(&worker, None).await, "interactive_only");
    refused(i.approve_pairing(&worker, &i.start_pairing("y").code).await, "interactive_only");

    let wrong = i.start_limited_pairing("x", Some(Limits { calls: vec!["a'b".into()], ..Limits::default() }));
    i.approve_pairing(&by, &wrong.code).await.unwrap();
    refused(i.finish_pairing(&wrong.secret).await, "key.wrong_limits");

    // Limits that cannot be read do not become none.
    let c = rusqlite::Connection::open(folder.path().join("server.sqlite")).unwrap();
    c.execute("UPDATE key SET limits = '{\"calls\": [], \"new\": 1}' WHERE limits IS NOT NULL", []).unwrap();
    refused(i.check_key(&key).await, "internal");
}

/// A file from before there were limits.
#[tokio::test]
async fn an_older_file() {
    let (folder, i, root) = server("true").await;
    let key = i.add_device(&root.account, None, "Phone", &[root.open]).await.unwrap().remove(0).key;
    drop(i);
    let c = rusqlite::Connection::open(folder.path().join("server.sqlite")).unwrap();
    c.execute_batch("ALTER TABLE key DROP COLUMN limits").unwrap();
    let workspaces = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
    let i = Identity::open(workspaces, "true".parse().unwrap()).await.unwrap();
    assert_eq!(i.check_key(&key).await.unwrap().limits(), None);
}
