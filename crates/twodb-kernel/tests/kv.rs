//! The two key-value stores, seen by two plugins.
use std::path::Path;
use twodb_kernel::{Kernel, MasterKey};
use twodb_sdk::{Scope, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod one_api {
    use twodb_contract::prelude::*;
    contract!("one", methods = [Set, Get, Rules]);
    #[method("one.set", allow_system)]
    pub struct Set(pub String);
    impl Returns for Set {
        type Output = ();
        type Error = Error;
    }
    /// Both values, and all keys.
    #[method("one.get", allow_system)]
    pub struct Get;
    impl Returns for Get {
        type Output = (Option<String>, Option<String>, Vec<String>);
        type Error = Error;
    }
    #[method("one.rules", allow_system)]
    pub struct Rules;
    impl Returns for Rules {
        type Output = ();
        type Error = Error;
    }
}
mod two_api {
    use twodb_contract::prelude::*;
    contract!("two", methods = [Get]);
    #[method("two.get", allow_system)]
    pub struct Get;
    impl Returns for Get {
        type Output = (Option<String>, Option<String>, Vec<String>);
        type Error = Error;
    }
}

twodb_sdk::plugin!(One, inline = "id = 'one'\nversion = '0.1.0'\ncapabilities = ['db', 'kv', 'kv.encrypted']\nscope.spaces = 'none'");
impl Plugin for One {
    fn register(r: &mut Registrar<Self>) {
        r.method(set);
        r.method(get);
        r.method(rules);
    }
}
twodb_sdk::plugin!(Two, inline = "id = 'two'\nversion = '0.1.0'\ncapabilities = ['kv', 'kv.encrypted']\nscope.spaces = 'none'");
impl Plugin for Two {
    fn register(r: &mut Registrar<Self>) {
        r.method(get_two);
    }
}

async fn set(cx: Cx<One>, one_api::Set(text): one_api::Set) -> Result<()> {
    cx.kv().set("a", &text).await?;
    cx.encrypted_kv().set("a", &text).await
}
async fn get(cx: Cx<One>, _: one_api::Get) -> Result<(Option<String>, Option<String>, Vec<String>)> {
    let secret = cx.encrypted_kv().get::<String>("a").await?;
    Ok((cx.kv().get("a").await?, secret.map(Secret::into_revealed), cx.kv().list("").await?))
}
async fn get_two(cx: Cx<Two>, _: two_api::Get) -> Result<(Option<String>, Option<String>, Vec<String>)> {
    let secret = cx.encrypted_kv().get::<String>("a").await?;
    Ok((cx.kv().get("a").await?, secret.map(Secret::into_revealed), cx.kv().list("").await?))
}
async fn rules(cx: Cx<One>, _: one_api::Rules) -> Result<()> {
    let (kv, secret) = (cx.kv(), cx.encrypted_kv());
    for key in ["x/b", "x/a", "x_c", "y", "X/z", "é/1"] {
        kv.set(key, &1).await?;
    }
    assert_eq!(kv.list("x/").await?, ["x/a", "x/b"]);
    assert_eq!(kv.list("é").await?, ["é/1"]);
    assert_eq!(kv.list("%").await?, [""; 0]);
    kv.set("y", &vec![1, 2]).await?;
    assert_eq!(kv.get::<Vec<i32>>("y").await?, Some(vec![1, 2]));
    let e = kv.get::<String>("y").await.unwrap_err();
    assert_eq!(e.code, "internal");
    assert_eq!((kv.delete("y").await?, kv.delete("y").await?), (true, false));
    // The two stores do not see each other.
    secret.set("s", &"hunter2").await?;
    assert_eq!((kv.get::<String>("s").await?, secret.list("").await?), (None, vec!["s".to_string()]));
    assert_eq!(format!("{:?}", secret.get::<String>("s").await?), "Some(***)");
    let e = secret.get::<i32>("s").await.unwrap_err();
    assert!(!format!("{e:?}").contains("hunter2"));

    for bad in ["", &"k".repeat(257), "a\0b"] {
        assert!(kv.set(bad, &1).await.is_err());
    }
    kv.set("large", &"x".repeat(65_000)).await?;
    assert!(kv.set("large", &"x".repeat(65_536)).await.is_err());

    let db = cx.db();
    let failed = db.tx(|tx| {
        tx.kv().set("t", &1)?;
        tx.encrypted_kv().set("t", &1)?;
        assert_eq!(tx.kv().get::<i32>("t")?, Some(1));
        assert_eq!(tx.encrypted_kv().get::<i32>("t")?, Some(Secret::new(1)));
        Err::<(), _>(Error::new("no", "no"))
    });
    assert!(failed.await.is_err());
    assert_eq!((kv.get::<i32>("t").await?, secret.delete("t").await?), (None, false), "undone with the transaction");
    Ok(())
}

fn text(s: &str) -> Option<String> {
    Some(s.into())
}

#[tokio::test]
async fn how_the_stores_behave() {
    TestKernel::start(|k| k.plugin::<One>()).await.as_system().call(one_api::Rules).await.unwrap();
}

#[tokio::test]
async fn plugins_and_workspaces_are_separate() {
    let t = TestKernel::start(|k| k.plugin::<One>().plugin::<Two>()).await;
    t.as_system().call(one_api::Set("hi".into())).await.unwrap();
    assert_eq!(t.as_system().call(one_api::Get).await, Ok((text("hi"), text("hi"), vec!["a".into()])));
    assert_eq!(t.as_system().call(two_api::Get).await, Ok((None, None, vec![])));
    let other = t.kernel().workspaces().create("Other", user("asha")).await.unwrap().id();
    let scope = Scope { workspace: other, user: None, spaces: vec![], trace: Id::new() };
    assert_eq!(t.kernel().call_inside(scope, one_api::Get).await, Ok((None, None, vec![])));
}

fn kernel(folder: &Path, keys: &[u8]) -> Kernel {
    let mut k = Kernel::server().plugin::<One>().plugin::<Two>().master_key(MasterKey::new([keys[0]; 32]));
    for old in &keys[1..] {
        k = k.old_master_key(MasterKey::new([*old; 32]));
    }
    k.start(folder).unwrap()
}

#[tokio::test]
async fn secrets_are_encrypted_and_tied_to_their_place() {
    let folder = tempfile::tempdir().unwrap();
    let k = kernel(folder.path(), &[1]);
    let w = k.workspaces().create("Home", user("asha")).await.unwrap();
    let scope = || Scope { workspace: w.id(), user: None, spaces: vec![], trace: Id::new() };
    k.call_inside(scope(), one_api::Set("needle".into())).await.unwrap();
    let sql = |s: &'static str| w.transaction(move |c| c.execute(s, []).map_err(Error::internal));
    let sealed = w
        .transaction(|c| c.query_row("SELECT value FROM _kernel_kv WHERE secret = 1", [], |r| r.get::<_, Vec<u8>>(0)).map_err(Error::internal))
        .await
        .unwrap();
    assert!(!sealed.windows(6).any(|w| w == b"needle"));

    // A row copied to another plugin or key, or changed, cannot be read.
    sql("INSERT INTO _kernel_kv SELECT 'two', 1, key, value FROM _kernel_kv WHERE secret = 1").await.unwrap();
    assert_eq!(k.call_inside(scope(), two_api::Get).await.map_err(Error::from).unwrap_err().code, "secret_unreadable");
    let other = k.workspaces().create("Other", user("asha")).await.unwrap();
    other
        .transaction(move |c| c.execute("INSERT INTO _kernel_kv VALUES('one', 1, 'a', ?1)", [sealed]).map_err(Error::internal))
        .await
        .unwrap();
    let elsewhere = Scope { workspace: other.id(), ..scope() };
    assert_eq!(k.call_inside(elsewhere, one_api::Get).await.map_err(Error::from).unwrap_err().code, "secret_unreadable");
    sql("UPDATE _kernel_kv SET value = substr(value, 1, 40) WHERE secret = 1").await.unwrap();
    assert_eq!(k.call_inside(scope(), one_api::Get).await.map_err(Error::from).unwrap_err().code, "secret_unreadable");
}

#[tokio::test]
async fn the_master_key_can_change() {
    let folder = tempfile::tempdir().unwrap();
    let k = kernel(folder.path(), &[1]);
    let id = k.workspaces().create("Home", user("asha")).await.unwrap().id();
    let scope = || Scope { workspace: id, user: None, spaces: vec![], trace: Id::new() };
    k.call_inside(scope(), one_api::Set("hi".into())).await.unwrap();
    drop(k);
    let k = kernel(folder.path(), &[2]); // the old one is forgotten
    assert_eq!(k.call_inside(scope(), one_api::Get).await.map_err(Error::from).unwrap_err().code, "secret_unreadable");
    k.workspaces().get(id).unwrap().info().await.unwrap();
    drop(k);
    let k = kernel(folder.path(), &[2, 3, 1]);
    k.workspaces().renew_secrets().await.unwrap();
    drop(k);
    let k = kernel(folder.path(), &[2]);
    assert_eq!(k.call_inside(scope(), one_api::Get).await.unwrap().1, text("hi"));
}

#[test]
fn a_master_key_is_needed() {
    let folder = tempfile::tempdir().unwrap();
    let e = Kernel::server().plugin::<One>().start(folder.path()).err().unwrap();
    assert_eq!(e.0, ["one uses kv.encrypted, which needs a master key"]);
    assert!("ab".repeat(32).parse::<MasterKey>().is_ok());
    for bad in ["", &"ab".repeat(31), &"zz".repeat(32), &"é".repeat(32)] {
        assert!(bad.parse::<MasterKey>().is_err());
    }
    assert_eq!(format!("{:?}", MasterKey::new([1; 32])), "MasterKey(***)");
}
