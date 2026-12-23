//! Calls between plugins, and calls from outside.
mod common;

use common::{Example, Second, example_api::*, second_api::*};
use serde_json::{Value, json};
use std::time::Duration;
use twodb_kernel::{Kernel, OutsideCall, SignedIn};
use twodb_sdk::{ContractInfo, Error, Id, Scope};
use twodb_sdk_test::{TestKernel, user};

async fn both() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Example>().plugin::<Second>()).await
}

/// As an app sends it: the name of the method and JSON. The caller is the owner.
async fn raw(t: &TestKernel, method: &str, params: Value) -> Result<Value, Error> {
    let spaces = vec![t.space("work").await];
    let signed_in = SignedIn::User(t.workspace().info().await?.owner);
    t.kernel().call_from_outside(OutsideCall { signed_in, workspace: t.workspace().id(), spaces, method, params }).await
}

#[tokio::test]
async fn a_plugin_calls_another_and_gets_the_right_type() {
    let t = both().await;
    let titles = ["a", "", "b"].map(String::from).to_vec();
    let done: Imported = t.as_user("asha").in_space("work").call(Import { titles }).await.unwrap();
    assert_eq!(done.items.iter().map(|i| &*i.title).collect::<Vec<_>>(), ["a", "b"]);
    assert!(done.items.iter().all(|i| i.user == user("asha")), "the user follows the call");
    assert_eq!((done.skipped, done.total), (1, 7), "the typed error was handled and the internal method reached");
}

#[tokio::test]
async fn internal_methods_cannot_be_reached_from_outside() {
    let t = both().await;
    let internal = raw(&t, "example.count", Value::Null).await.unwrap_err();
    assert_eq!(internal.code, "method_not_found");
    let made_up = raw(&t, "example.xxxxx", Value::Null).await.unwrap_err();
    assert_eq!(internal.message.replace("count", "xxxxx"), made_up.message, "the answer must not show that it exists");
    // Also not with wrong parameters, or in another spelling.
    assert_eq!(raw(&t, "example.count", json!({"x": 1})).await.unwrap_err(), internal);
    for name in ["Example.count", "example.count ", "example/count", ""] {
        assert_eq!(raw(&t, name, Value::Null).await.unwrap_err().code, "method_not_found", "{name}");
    }
    assert_eq!(t.as_user("asha").in_space("work").inside().call(CountItems).await, Ok(7));
}

#[tokio::test]
async fn every_method_that_is_not_public_is_hidden() {
    let t = both().await;
    let all = [common::example_api::Contract::METHODS, common::second_api::Contract::METHODS].concat();
    for m in all {
        let call = raw(&t, m.name, json!({"title": "a", "titles": ["a"]}));
        let reply = tokio::time::timeout(Duration::from_millis(50), call).await; // one of them is slow
        let hidden = matches!(reply, Ok(Err(e)) if e.code == "method_not_found");
        assert_eq!(hidden, !m.public, "{}", m.name);
    }
}

#[tokio::test]
async fn json_from_outside() {
    let t = both().await;
    let item = raw(&t, "example.create", json!({"title": "a"})).await.unwrap();
    let owner = t.workspace().info().await.unwrap().owner;
    assert_eq!((&item["title"], &item["user"]), (&json!("a"), &json!(owner)));
    assert_eq!(raw(&t, "example.create", json!({"title": 5})).await.unwrap_err().code, "invalid_params");
    assert_eq!(raw(&t, "example.create", Value::Null).await.unwrap_err().code, "invalid_params");
    // Without fields, all of these mean the same.
    for params in [Value::Null, json!({})] {
        assert_eq!(raw(&t, "example.who", params.clone()).await, Ok(json!("user")));
        assert_eq!(raw(&t, "second.ask_who", params).await.unwrap(), json!(format!("second for {owner}")));
    }
}

#[tokio::test]
async fn errors_as_the_caller_sees_them() {
    let t = both().await;
    let asha = t.as_user("asha").in_space("work");
    let e = asha.call(CreateItem { title: String::new() }).await.unwrap_err();
    assert_eq!((&*e.code, &*e.message, e.data), ("example.title_empty", "The title is empty.", None));
    // An error of the other plugin keeps its own code and data on the way through.
    let e = asha.call(Import { titles: vec!["x".repeat(21)] }).await.unwrap_err();
    assert_eq!((&*e.code, e.data), ("example.title_too_long", Some(json!({"most": 20}))));
    assert_eq!(asha.call(Import { titles: vec![] }).await.unwrap_err().code, "second.nothing");
}

#[tokio::test]
async fn the_kernel_says_who_calls() {
    let t = both().await;
    let asha = t.as_user("asha").in_space("work");
    assert_eq!(asha.call(WhoCalls {}).await.unwrap(), "user");
    assert_eq!(asha.call(AskWho).await.unwrap(), format!("second for {}", user("asha")));
    let signed_in = SignedIn::ApiKey { key: Id::new(), user: user("asha") };
    let spaces = vec![t.space("work").await];
    let call = OutsideCall { signed_in, workspace: t.workspace().id(), spaces, method: "example.who", params: Value::Null };
    assert_eq!(t.kernel().call_from_outside(call).await, Ok(json!("key")));
}

#[tokio::test]
async fn work_without_a_user() {
    let t = both().await;
    t.as_system().call(Cleanup).await.unwrap();
    assert_eq!(t.as_system().in_space("work").call(CountItems).await.unwrap_err().code, "user_required");
}

#[tokio::test]
async fn spaces_are_checked() {
    let t = both().await;
    let asha = t.as_user("asha");
    assert_eq!(asha.call(WhoCalls {}).await.unwrap_err().code, "scope.space_required");
    assert_eq!(asha.call(OneSpace).await.unwrap_err().code, "scope.space_required");
    let two = asha.in_space("work").in_space("home");
    assert_eq!(two.call(OneSpace).await.unwrap_err().code, "scope.single_space_only");
    assert_eq!(two.call(WhoCalls {}).await.unwrap(), "user");
    assert_eq!(two.call(EachSpace).await.unwrap(), [t.space("work").await, t.space("home").await]);
}

#[tokio::test]
async fn a_crash_stays_in_its_call() {
    let t = both().await;
    let asha = t.as_user("asha").in_space("work");
    let e = asha.call(Crash).await.unwrap_err();
    assert_eq!((&*e.code, e.detail), ("internal", None), "the caller does not get the reason");
    assert!(!e.message.contains("secret"));
    assert_eq!(asha.call(WhoCalls {}).await.unwrap(), "user");
}

#[tokio::test]
async fn calls_in_a_circle_end() {
    let e = both().await.as_user("asha").in_space("work").call(Loop).await.unwrap_err();
    assert_eq!(e.code, "internal");
}

#[tokio::test]
async fn members_and_spaces_must_exist() {
    let t = both().await;
    let (work, here, elsewhere) = (t.space("work").await, t.workspace().id(), Id::new());
    t.as_user("asha").in_space("work").call(WhoCalls {}).await.unwrap();
    let call = async |name, workspace, spaces| {
        let signed_in = SignedIn::User(user(name));
        t.kernel().call_from_outside(OutsideCall { signed_in, workspace, spaces, method: "example.who", params: Value::Null }).await
    };
    call("asha", here, vec![work]).await.unwrap();
    let stranger = call("ben", here, vec![work]).await.unwrap_err();
    assert_eq!(stranger.code, "workspace.not_found");
    assert_eq!(stranger, call("asha", elsewhere, vec![work]).await.unwrap_err(), "a stranger must not learn that it exists");
    assert_eq!(call("asha", here, vec![Id::new()]).await.unwrap_err().code, "scope.space_not_found");
    // Also from inside, e.g. a job of somebody who has left.
    let scope = |user, spaces| Scope { workspace: here, user, spaces, trace: Id::new() };
    assert!(t.kernel().call_inside(scope(Some(user("ben")), vec![work]), CountItems).await.is_err());
    // A method that ignores spaces does not look at them.
    t.kernel().call_inside(scope(None, vec![Id::new()]), Cleanup).await.unwrap();
}

#[tokio::test(start_paused = true)]
async fn a_slow_call_is_stopped() {
    let folder = tempfile::tempdir().unwrap();
    let kernel = Kernel::server().plugin::<Example>().time_limit(Duration::from_secs(5)).start(folder.path()).unwrap();
    let w = kernel.workspaces().create("Test", user("asha")).await.unwrap();
    let (signed_in, spaces) = (SignedIn::User(user("asha")), vec![w.spaces().await.unwrap()[0].id]);
    let call = OutsideCall { signed_in, workspace: w.id(), spaces, method: "example.slow", params: Value::Null };
    assert_eq!(kernel.call_from_outside(call).await.unwrap_err().code, "timeout");
}
