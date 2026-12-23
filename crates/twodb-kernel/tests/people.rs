//! Methods for some people only, and values for the whole server.
use std::path::Path;
use twodb_kernel::{Kernel, MasterKey, OutsideCall, SignedIn};
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod one_api {
    use twodb_contract::prelude::*;
    contract!("one", methods = [Person, Owner, Admin, Read, Sneak, Claim, Later], jobs = [Again]);
    #[method("one.person", public, interactive_only)]
    pub struct Person;
    impl Returns for Person {
        type Output = ();
        type Error = Error;
    }
    #[method("one.owner", public, only = "workspace_owner")]
    pub struct Owner;
    impl Returns for Owner {
        type Output = ();
        type Error = Error;
    }
    /// Saves the value in both stores.
    #[method("one.admin", public, only = "super_admin")]
    pub struct Admin(pub String);
    impl Returns for Admin {
        type Output = ();
        type Error = Error;
    }
    #[method("one.read", public)]
    pub struct Read;
    impl Returns for Read {
        type Output = (Option<String>, Option<String>, Vec<String>);
        type Error = Error;
    }
    /// Tries to save although it is for everybody.
    #[method("one.sneak", public)]
    pub struct Sneak;
    impl Returns for Sneak {
        type Output = ();
        type Error = Error;
    }
    /// Whether this workspace has it afterwards.
    #[method("one.claim", public)]
    pub struct Claim(pub String, pub bool);
    impl Returns for Claim {
        type Output = bool;
        type Error = Error;
    }
    /// Starts a job that calls `Person`.
    #[method("one.later", public)]
    pub struct Later;
    impl Returns for Later {
        type Output = ();
        type Error = Error;
    }
    #[job("one.job", retry = 0)]
    pub struct Again;
}
mod two_api {
    use twodb_contract::prelude::*;
    contract!("two", methods = [Through, Sneak]);
    /// Calls a method of the other plugin.
    #[method("two.through", public)]
    pub struct Through(pub String);
    impl Returns for Through {
        type Output = Option<String>;
        type Error = Error;
    }
    /// For super admins, but the write happens in a method that is not.
    #[method("two.sneak", public, only = "super_admin")]
    pub struct Sneak;
    impl Returns for Sneak {
        type Output = ();
        type Error = Error;
    }
}
use one_api::*;
use two_api::Through;

twodb_sdk::plugin!(One, inline = "id = 'one'\nversion = '0.1.0'\ncapabilities = ['kv.server', 'queue']\nscope.spaces = 'none'");
impl Plugin for One {
    fn register(r: &mut Registrar<Self>) {
        r.method(person);
        r.method(owner);
        r.method(admin);
        r.method(read);
        r.method(sneak);
        r.method(claim);
        r.method(later);
        r.job(job);
    }
}
async fn person(_: Cx<One>, _: Person) -> Result<()> {
    Ok(())
}
async fn owner(_: Cx<One>, _: Owner) -> Result<()> {
    Ok(())
}
async fn admin(cx: Cx<One>, Admin(v): Admin) -> Result<()> {
    if v.is_empty() {
        assert!(cx.server_kv().delete("a").await? && cx.server_encrypted_kv().delete("a").await?);
        return Ok(());
    }
    cx.server_kv().set("a", &v).await?;
    cx.server_encrypted_kv().set("a", &v).await
}
async fn read(cx: Cx<One>, _: Read) -> Result<(Option<String>, Option<String>, Vec<String>)> {
    let secret = cx.server_encrypted_kv().get::<String>("a").await?;
    Ok((cx.server_kv().get("a").await?, secret.map(Secret::into_revealed), cx.server_kv().list("").await?))
}
async fn sneak(cx: Cx<One>, _: Sneak) -> Result<()> {
    assert!(cx.server_encrypted_kv().set("a", &1).await.is_err());
    assert!(cx.server_kv().delete("a").await.is_err());
    cx.server_kv().set("a", &1).await
}
async fn claim(cx: Cx<One>, Claim(name, get): Claim) -> Result<bool> {
    if get { cx.server_kv().claim(&name).await? } else { return cx.server_kv().release(&name).await }
    Ok(cx.server_kv().claimed_by(&name).await? == Some(cx.scope().workspace))
}
async fn later(cx: Cx<One>, _: Later) -> Result<()> {
    cx.enqueue(Again).await
}
async fn job(cx: Cx<One>, _: Again) -> Result<()> {
    Ok(cx.call(Person).await?)
}

twodb_sdk::plugin!(Two, inline = "id = 'two'\nversion = '0.1.0'\nrequires = ['one-api@^0.1']\ncapabilities = ['kv.server']\nscope.spaces = 'none'");
impl Plugin for Two {
    fn register(r: &mut Registrar<Self>) {
        r.method(through);
        r.method(sneak_two);
    }
}
async fn through(cx: Cx<Two>, Through(what): Through) -> Result<Option<String>> {
    match &*what {
        "person" => cx.call(Person).await?,
        "owner" => cx.call(Owner).await?,
        "admin" => cx.call(Admin("through".into())).await?,
        _ => return cx.server_kv().get("a").await,
    }
    Ok(None)
}
async fn sneak_two(cx: Cx<Two>, _: two_api::Sneak) -> Result<()> {
    Ok(cx.call(Sneak).await?)
}

fn code<T: std::fmt::Debug>(r: Result<T>) -> String {
    r.unwrap_err().code.into_owned()
}
fn text(s: &str) -> Option<String> {
    Some(s.into())
}

#[tokio::test]
async fn who_may_call() {
    let t = TestKernel::start(|k| k.plugin::<One>().plugin::<Two>()).await;
    let (asha, owner) = (t.as_user("asha"), t.as_owner());
    asha.call(Person).await.unwrap();
    owner.call(Owner).await.unwrap();
    asha.clone().super_admin().call(Person).await.unwrap();
    asha.clone().super_admin().call(Admin("a".into())).await.unwrap();
    // The person counts, also through another plugin.
    asha.call(Through("person".into())).await.unwrap();
    owner.call(Through("owner".into())).await.unwrap();
    asha.clone().super_admin().call(Through("admin".into())).await.unwrap();

    assert_eq!(code(asha.call(Owner).await), "forbidden");
    assert_eq!(code(asha.clone().super_admin().call(Owner).await), "forbidden", "a super admin is not the owner");
    assert_eq!(code(asha.call(Through("owner".into())).await), "forbidden");
    assert_eq!(code(asha.call(Admin("b".into())).await), "forbidden");
    assert_eq!(code(owner.call(Admin("b".into())).await), "forbidden");
    assert_eq!(code(asha.call(Through("admin".into())).await), "forbidden");
    for script in [asha.clone().api_key(), owner.clone().api_key()] {
        assert_eq!(code(script.call(Person).await), "interactive_only");
        assert_eq!(code(script.call(Owner).await), "interactive_only");
        assert_eq!(code(script.call(Admin("b".into())).await), "interactive_only");
        assert_eq!(code(script.call(Through("person".into())).await), "interactive_only");
        script.call(Read).await.unwrap();
    }
    assert_eq!(code(owner.clone().inside().call(Owner).await), "interactive_only", "the server's own work");
    asha.call(Later).await.unwrap();
    assert!(t.run_jobs().await[0].1.as_ref().unwrap().starts_with("Only a signed-in person"));

    // Following the owner.
    t.workspace().hand_over(t.workspace().info().await.unwrap().owner, user("asha")).await.unwrap();
    asha.call(Owner).await.unwrap();
    assert_eq!(code(owner.call(Owner).await), "forbidden");
}

#[tokio::test]
async fn disabled_users_are_strangers() {
    let t = TestKernel::start(|k| k.plugin::<One>().plugin::<Two>()).await;
    t.as_user("asha").call(Later).await.unwrap();
    t.as_user("ben").call(Read).await.unwrap();
    t.kernel().workspaces().set_disabled_users([user("asha")].into());
    assert_eq!(code(t.as_user("asha").call(Read).await), "workspace.not_found");
    t.as_user("ben").call(Read).await.unwrap();
    assert!(t.run_jobs().await[0].1.as_ref().unwrap().starts_with("user_inactive"));
    t.kernel().workspaces().set_disabled_users(Default::default());
    t.as_user("asha").call(Read).await.unwrap();
}

fn kernel(folder: &Path, keys: &[u8]) -> Kernel {
    let mut k = Kernel::server().plugin::<One>().plugin::<Two>().master_key(MasterKey::new([keys[0]; 32]));
    for old in &keys[1..] {
        k = k.old_master_key(MasterKey::new([*old; 32]));
    }
    k.start(folder).unwrap()
}
async fn call<M: twodb_sdk::Method>(k: &Kernel, w: WorkspaceId, request: M) -> Result<M::Output> {
    let signed_in = SignedIn::SuperAdmin(user("asha"));
    let params = serde_json::to_value(request).unwrap();
    let reply = k.call_from_outside(OutsideCall { signed_in, workspace: w, spaces: vec![], method: M::NAME, params }).await?;
    Ok(serde_json::from_value(reply).unwrap())
}

#[tokio::test]
async fn values_for_the_whole_server() {
    let folder = tempfile::tempdir().unwrap();
    let k = kernel(folder.path(), &[1]);
    let a = k.workspaces().create("A", user("asha")).await.unwrap().id();
    let b = k.workspaces().create("B", user("asha")).await.unwrap().id();
    call(&k, a, Admin("needle".into())).await.unwrap();
    let wanted = (text("needle"), text("needle"), vec!["a".to_string()]);
    assert_eq!(call(&k, b, Read).await, Ok(wanted.clone()));
    assert_eq!(call(&k, a, Through("read".into())).await, Ok(None), "each plugin has its own");
    assert!(call(&k, a, Sneak).await.is_err());
    assert!(call(&k, a, two_api::Sneak).await.is_err());
    assert_eq!(call(&k, b, Read).await, Ok(wanted.clone()));

    let sealed = k.workspaces().shared(|c| c.query_row("SELECT value FROM _kernel_kv WHERE secret = 1", [], |r| r.get::<_, Vec<u8>>(0)).map_err(Error::internal));
    assert!(!sealed.await.unwrap().windows(6).any(|w| w == b"needle"));
    drop(k);
    let k = kernel(folder.path(), &[2, 1]);
    drop(k);
    let k = kernel(folder.path(), &[2]);
    assert_eq!(call(&k, b, Read).await, Ok(wanted));
    call(&k, a, Admin("".into())).await.unwrap();
    assert_eq!(call(&k, b, Read).await, Ok((None, None, vec![])));
}

#[tokio::test]
async fn names_only_one_workspace_can_have() {
    let folder = tempfile::tempdir().unwrap();
    let k = kernel(folder.path(), &[1]);
    let a = k.workspaces().create("A", user("asha")).await.unwrap().id();
    let b = k.workspaces().create("B", user("asha")).await.unwrap().id();
    let get = |n: &str| Claim(n.into(), true);
    for _ in 0..2 {
        assert_eq!(call(&k, a, get("x.com")).await, Ok(true));
    }
    assert_eq!(call(&k, b, get("x.com")).await.unwrap_err().code, "claim.taken");
    assert_eq!(call(&k, b, Claim("x.com".into(), false)).await, Ok(false), "not theirs");
    assert_eq!(call(&k, b, get("x.com")).await.unwrap_err().code, "claim.taken");
    assert_eq!(call(&k, a, Claim("x.com".into(), false)).await, Ok(true));
    assert_eq!(call(&k, b, get("x.com")).await, Ok(true));
    assert!(call(&k, b, get("")).await.is_err());
    k.workspaces().delete(b).await.unwrap();
    assert_eq!(call(&k, a, get("x.com")).await, Ok(true));
    // The server stopped before it could release a name.
    let gone = Id::<()>::new().to_string();
    k.workspaces().shared(move |c| c.execute("INSERT INTO _kernel_claim VALUES('one', 'y.com', ?1)", [gone]).map_err(Error::internal)).await.unwrap();
    assert_eq!(call(&k, a, get("y.com")).await.unwrap_err().code, "claim.taken");
    drop(k);
    let k = kernel(folder.path(), &[1]);
    assert_eq!(call(&k, a, get("y.com")).await, Ok(true));
    assert_eq!(call(&k, a, get("x.com")).await, Ok(true));
}

#[test]
fn a_master_key_is_needed() {
    let folder = tempfile::tempdir().unwrap();
    let e = Kernel::server().plugin::<One>().start(folder.path()).err().unwrap();
    assert_eq!(e.0, ["one uses kv.server, which needs a master key"]);
}
